import { z } from 'zod';
import type {
  ExplorerCondition,
  ExplorerConfig,
  ExplorerGroup,
  ExplorerResult,
  ExplorerRow,
} from './behavior-explorer-types';

const field = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\w$.-]+$/);
const event = z.string().trim().min(1).max(50);
// Identifiers can join records, but must not appear as group labels or numeric detail columns.
const measure = field.refine(
  key =>
    !/(^|[_.-])(id|uuid|token|email|password|secret|cookie|authorization|phone)($|[_.-])/i.test(
      key.replace(/([a-z])([A-Z])/g, '$1_$2'),
    ),
  'Choose a category or measure, not an identifier',
);
const condition = z
  .strictObject({
    field,
    op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'exists', 'missing']),
    value: z.string().min(1).max(500).optional(),
    otherField: field.optional(),
  })
  .refine(
    c =>
      ['exists', 'missing'].includes(c.op)
        ? !c.otherField && !c.value
        : !!c.otherField !== !!c.value,
    'Expected one operand for a comparison',
  );
const step = z.strictObject({
  event,
  conditions: z.array(condition).max(8),
  match: z
    .strictObject({ step: z.number().int().min(0).max(6), field, previousField: field })
    .optional(),
  allowSame: z.boolean().optional(),
  firstBy: field.optional(),
});

export const explorerConfigSchema = z
  .strictObject({
    mode: z.enum(['objects', 'funnel']),
    steps: z.array(step).min(1).max(8),
    groupBy: z.array(measure).max(3),
    objectKeys: z.array(field).max(3),
    lookup: z.strictObject({ event, key: field, sequence: field }).optional(),
    sequence: field.optional(),
    numerator: measure.optional(),
    denominator: measure.optional(),
    duration: measure.optional(),
    durationUnit: z.string().trim().min(1).max(24).optional(),
  })
  .refine(
    c => (c.mode === 'objects' ? c.steps.length === 1 && !c.steps[0].firstBy : c.steps.length >= 2),
    'Check the step count',
  )
  .refine(
    c => c.steps.every((s, i) => (!s.match || s.match.step < i) && (!s.allowSame || i > 0)),
    'Match a prior step',
  )
  .refine(
    c => !!c.numerator === !!c.denominator && (!c.durationUnit || !!c.duration),
    'Incomplete measure',
  )
  .refine(
    c => c.mode === 'objects' || !(c.objectKeys.length || c.sequence || c.numerator || c.duration),
    'Object measures require objects mode',
  );

export class ExplorerCapacityError extends Error {}

function get(row: ExplorerRow, key?: string) {
  if (!key || !Object.hasOwn(row.props, key)) return undefined;
  const v = row.props[key];
  return typeof v === 'string' && !v.trim() ? undefined : v;
}
function number(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
function matches(row: ExplorerRow, c: ExplorerCondition) {
  const a = get(row, c.field);
  if (c.op === 'exists') return a !== undefined;
  if (c.op === 'missing') return a === undefined;
  const b = c.otherField ? get(row, c.otherField) : c.value;
  if (a === undefined || b === undefined) return false;
  if (c.op === 'eq' || c.op === 'ne') {
    const equal = c.otherField ? a === b : String(a) === b;
    return c.op === 'eq' ? equal : !equal;
  }
  const n = c.otherField ? b : Number(b);
  if (typeof a !== 'number' || typeof n !== 'number' || !Number.isFinite(n)) return false;
  switch (c.op) {
    case 'gt':
      return a > n;
    case 'gte':
      return a >= n;
    case 'lt':
      return a < n;
    case 'lte':
      return a <= n;
  }
}
function dimensions(row: ExplorerRow, keys: string[]) {
  return keys.map(k => {
    const v = get(row, k);
    if (v === undefined) return null;
    const text = String(v);
    return text.length > 200 || /[@?#\s]|:\/\/|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i.test(text)
      ? null
      : text;
  });
}
type Quality = ExplorerResult['quality'];
type Snapshot = { row: ExplorerRow; rank: number; count: number; conflict: boolean };
function objectId(row: ExplorerRow, keys: string[]) {
  const values = keys.map(k => get(row, k));
  return values.includes(undefined) ? null : JSON.stringify([row.visit, ...values]);
}
// Keep only the highest rank. A conflict at a lower rank cannot poison a later correction.
function latest(rows: ExplorerRow[], keys: string[], seq: string | undefined, q: Quality) {
  const result = new Map<string, Snapshot>();
  for (const row of rows) {
    const key = objectId(row, keys);
    const rank = seq ? number(get(row, seq)) : row.time;
    if (!key || rank === null || (seq && !Number.isSafeInteger(rank))) {
      q.missingKeys++;
      continue;
    }
    const prev = result.get(key);
    if (!prev || prev.rank < rank) {
      result.set(key, { row, rank, count: (prev?.count ?? 0) + 1, conflict: false });
    } else {
      prev.count++;
      if (
        prev.rank === rank &&
        (Object.keys(row.props).length !== Object.keys(prev.row.props).length ||
          Object.keys(row.props).some(k => get(row, k) !== get(prev.row, k)))
      )
        prev.conflict = true;
    }
  }
  for (const [key, s] of result)
    if (s.conflict) {
      q.conflicts++;
      result.delete(key);
    }
  return result;
}
function enrich(rows: ExplorerRow[], config: ExplorerConfig, q: Quality) {
  const { lookup } = config;
  const selected = new Set(config.steps.map(s => s.event));
  const input = rows.filter(r => selected.has(r.event));
  if (!lookup) return input;
  const index = latest(
    rows.filter(r => r.event === lookup.event),
    [lookup.key],
    lookup.sequence,
    q,
  );
  return input.map(row => {
    if (row.event === lookup.event) return row;
    const key = objectId(row, [lookup.key]);
    const snapshot = key && index.get(key);
    if (!snapshot) return row;
    // Do not manufacture object keys, ordering evidence or transport metadata.
    const props = { ...snapshot.row.props };
    for (const k of [
      lookup.sequence,
      ...config.objectKeys,
      ...config.steps.flatMap(step => (step.firstBy ? [step.firstBy] : [])),
      config.sequence,
      '$path',
      '$referrer',
      'access_type',
      'synthetic',
      'run_id',
    ]) {
      if (k) delete props[k];
    }
    return { ...row, props: { ...props, ...row.props } };
  });
}

function bucket(dimensions: (string | null)[], steps: number) {
  const group: ExplorerGroup = {
    dimensions,
    count: 0,
    visits: 0,
    repeatVisits: 0,
    steps: Array(steps).fill(0),
    distribution: Array(6).fill(0),
    durationCount: 0,
    durationMean: null,
  };
  const seen = new Map<string, number>();
  return { group, seen };
}
type Bucket = ReturnType<typeof bucket>;
function countObject(
  { group, seen }: Bucket,
  visit: string,
  detail: ExplorerResult['details'][number],
  progress: boolean,
) {
  const times = seen.get(visit) ?? 0;
  if (!times) group.visits++;
  if (times === 1) group.repeatVisits++;
  seen.set(visit, times + 1);
  group.count++;
  const { numerator: n, denominator: d, duration } = detail;
  if (progress) group.distribution[n !== null && d && n <= d ? Math.floor((n / d) * 4) : 5]++;
  if (duration !== null) {
    const mean = group.durationMean ?? 0;
    group.durationMean = mean + (duration - mean) / ++group.durationCount;
  }
}

// Retain alternative paths only while a later join could distinguish them.
// Equal timestamps on different records never prove order.
function funnels(
  config: ExplorerConfig,
  rows: ExplorerRow[],
  add: (dims: (string | null)[], visit: string, depth: number) => void,
) {
  const { steps, groupBy } = config;
  const refs = steps.map((_, i) =>
    steps.slice(i + 1).flatMap(s => (s.match && s.match.step <= i ? [s.match] : [])),
  );
  type Path = { dims: (string | null)[]; rows: ExplorerRow[] };
  const states = steps.map(() => new Map<string, Path>());
  const first = steps.map(() => new Set<unknown>());
  let visit: string | undefined;
  let budget = 1_000_000;
  let retained = 0;
  for (const row of rows.sort((a, b) =>
    a.visit === b.visit ? a.time - b.time : a.visit < b.visit ? -1 : 1,
  )) {
    if (visit !== row.visit) {
      visit = row.visit;
      retained = 0;
      for (const s of states) s.clear();
      for (const keys of first) keys.clear();
    }
    for (const [i, step] of steps.entries()) {
      if (step.event !== row.event) continue;
      if (step.firstBy) {
        const key = get(row, step.firstBy);
        if (key === undefined || first[i].has(key)) continue;
        first[i].add(key);
      }
      if (!step.conditions.every(c => matches(row, c))) continue;
      const candidates = i
        ? states[i - 1].values()
        : [{ dims: dimensions(row, groupBy), rows: [] }];
      for (const path of candidates) {
        if (--budget < 0) throw new ExplorerCapacityError();
        const prev = path.rows[i - 1];
        if (prev && row.time <= prev.time && !(step.allowSame && prev === row)) continue;
        const m = step.match;
        if (
          m &&
          (get(row, m.field) === undefined ||
            get(row, m.field) !== get(path.rows[m.step], m.previousField))
        )
          continue;
        const next = { dims: path.dims, rows: [...path.rows, row] };
        const key = JSON.stringify([
          next.dims,
          ...refs[i].map(r => get(next.rows[r.step], r.previousField)),
        ]);
        const prior = states[i].get(key);
        if (prior) {
          // Preserve a same-record witness when equivalent paths tie in time.
          if (prior.rows[i].time === row.time && steps[i + 1]?.allowSame) states[i].set(key, next);
          continue;
        }
        if (++retained > 40000) throw new ExplorerCapacityError();
        states[i].set(key, next);
        add(next.dims, row.visit, i + 1);
      }
    }
  }
}
export function analyzeBehavior(config: ExplorerConfig, rows: ExplorerRow[]): ExplorerResult {
  const quality: Quality = {
    rows: rows.length,
    unmarked: rows.filter(r => r.synthetic === null).length,
    unknownAccess: rows.filter(r => r.accessType === 'unknown').length,
    missingKeys: 0,
    conflicts: 0,
    limited: false,
  };
  const input = enrich(rows, config, quality);
  const n = config.mode === 'funnel' ? config.steps.length : 0;
  const total = bucket([], n);
  const groups = new Map<string, Bucket>();
  function targets(dims: (string | null)[]) {
    if (!dims.length) return [total];
    const key = JSON.stringify(dims);
    let group = groups.get(key);
    if (!group) {
      group = bucket(dims, n);
      groups.set(key, group);
    }
    return [total, group];
  }
  const details: ExplorerResult['details'] = [];
  if (config.mode === 'objects') {
    const objects = latest(input, config.objectKeys, config.sequence, quality);
    for (const { row, count } of objects.values()) {
      if (!config.steps[0].conditions.every(c => matches(row, c))) continue;
      const detail = {
        index: total.group.count + 1,
        dimensions: dimensions(row, config.groupBy),
        numerator: number(get(row, config.numerator)),
        denominator: number(get(row, config.denominator)),
        duration: number(get(row, config.duration)),
        snapshots: count,
      };
      if (details.length < 100) details.push(detail);
      for (const b of targets(detail.dimensions))
        countObject(b, row.visit, detail, !!config.numerator);
    }
  } else {
    funnels(config, input, (dims, visit, depth) => {
      for (const { group, seen } of targets(dims)) {
        const previous = seen.get(visit) ?? 0;
        if (previous >= depth) continue;
        if (!previous) {
          group.count++;
          group.visits++;
        }
        for (let i = previous; i < depth; i++) group.steps[i]++;
        seen.set(visit, depth);
      }
    });
  }
  quality.limited = groups.size > 100 || (total.group.count > details.length && !n);
  return {
    total: total.group,
    groups: [...groups.values()]
      .map(b => b.group)
      .sort((a, b) => b.count - a.count)
      .slice(0, 100),
    groupCount: groups.size,
    details,
    quality,
  };
}
