import type { TelemetryRow } from './telemetry-summary';

// Never copy arbitrary URL parameters to the report, even from a custom collector.
const sources = new Set(
  'github gitlab wechat weixin weibo zhihu xiaohongshu bilibili youtube douyin tiktok vimeo chatgpt claude gemini perplexity copilot deepseek grok kimi doubao qwen hackernews v2ex stackoverflow juejin csdn discord producthunt x twitter linkedin reddit google bing baidu newsletter deployment-verification'.split(
    ' ',
  ),
);
const media = new Set(
  'organic seo social social-media social_media email newsletter paid cpc ppc display paid_social paid-social cpm referral ai llm video community forum profile readme article post bio description comment share launch demo promotion deployment-verification link verification'.split(
    ' ',
  ),
);
const allowed = (values: Set<string>, value?: string) =>
  value && values.has(value) ? value : 'unknown';

const paths = {
  home: ['home', 'preview', 'article', 'read'],
  search: ['search', 'click', 'article', 'read'],
  continueReading: ['article', 'read', 'nextArticle'],
  author: ['article', 'profile', 'intent'],
  game: ['available', 'hit', 'fullClear'],
  gameGuide: ['hit', 'guide', 'article', 'read'],
};
type Path = keyof typeof paths;
const related: Record<Path, string[]> = {
  home: ['navigation', 'reading', 'copy'],
  search: ['search', 'navigation', 'reading', 'copy'],
  continueReading: ['navigation', 'reading', 'copy'],
  author: ['navigation', 'feedback'],
  game: ['navigation'],
  gameGuide: ['navigation', 'reading', 'copy'],
};
const time = (r: TelemetryRow) => +new Date(r.createdAt);
const visit = (r: TelemetryRow) => `${r.properties.run_id}|${r.visitId}`;
const page = (r: TelemetryRow) => `${visit(r)}|${r.properties.page_id}`;
type Props = TelemetryRow['properties'];
const isArticle = (p?: Props) =>
  p?.is_article === true ||
  (p?.is_article === undefined && /^[a-z]+:notes:/.test(String(p?.page_key)));
const full = (p: Props) => p.completed === true && p.scope === 'full' && p.total === p.full_total;
const qualifies = (p: Props) =>
  Number(p.active_ms) >= 15000 && p.scrolled === true && Number(p.depth_pct) >= 50;

// A rolling multiset counts distinct articles without treating repeated PV as new notes.
function rapidTraversal(notes: { at: number; key: string }[]) {
  const counts = new Map<string, number>();
  let start = 0;
  for (const note of notes) {
    while (note.at - notes[start].at > 60000) {
      const key = notes[start++].key;
      const n = (counts.get(key) ?? 1) - 1;
      if (n === 0) counts.delete(key);
      else counts.set(key, n);
    }
    counts.set(note.key, (counts.get(note.key) ?? 0) + 1);
    if (counts.size >= 10) return true;
  }
  return false;
}

// Keep the earliest evidence for each prerequisite, never just the last attempt.
// The latest page snapshot supplies labels only.
function inspect(rows: TelemetryRow[], pages: Map<string, Props>) {
  const stages = { home: 0, search: 0, continueReading: 0, author: 0, game: 0, gameGuide: 0 };
  const reached = (name: Path, n: number) => {
    stages[name] = Math.max(stages[name], n);
  };
  const times = new Map<string, number>();
  const notes: { at: number; key: string }[] = [];
  let landing: TelemetryRow | undefined;
  let action = false,
    scroll = false,
    game = false,
    clear = false,
    contact = false,
    intent = false;
  let pageCount = 0;
  const signals = new Map<string, { kind: string; feature: string; events: number }>();
  const actions = new Set<string>();
  const diagnosed = new Set<string>();
  // A click can sort before its search by event ID. Index the first delivery of
  // each action in this visit before evaluating same-millisecond search pairs.
  const searchSequences = new Map<string, number>();
  const events = rows.filter(row => {
    if (row.eventName !== 'blog_interaction') return true;
    const p = row.properties;
    const actionId = String(p.action_id);
    if (actions.has(actionId)) return false;
    actions.add(actionId);
    if (p.action === 'search' && typeof p.action_seq === 'number') {
      const key = `${p.page_id}|${time(row)}`;
      searchSequences.set(key, Math.min(searchSequences.get(key) ?? Infinity, p.action_seq));
    }
    return true;
  });
  for (const row of events) {
    const t = time(row);
    const mark = (key: string) => {
      if (!times.has(key)) times.set(key, t);
    };
    const after = (key: string) => (times.get(key) ?? Infinity) < t;
    const p = row.properties;
    const id = String(p.page_id);
    const info = pages.get(page(row));
    const key = String(info?.page_key ?? '');
    const target = p.target_key;
    const round = `${id}|${p.round_id}`;
    const onArticle = isArticle(info) && after(`pv:${id}`);
    if (row.eventName === 'pageview') {
      if (times.has(`pv:${id}`)) continue;
      landing ??= row;
      pageCount++;
      mark(`pv:${id}`);
      if (info?.game_available) {
        reached('game', 1);
        mark(`available:${id}`);
      }
      if (/^[a-z]+:home$/.test(key)) {
        reached('home', 1);
        mark(`home:${id}`);
      }
      if (isArticle(info)) {
        notes.push({ at: t, key });
        reached('continueReading', 1);
        reached('author', 1);
        if (info?.previous_key && info.previous_key !== key && after(`read:${info.previous_key}`))
          reached('continueReading', 3);
        for (const name of ['home', 'search', 'gameGuide'] as const) {
          if (after(`${name}Target:${key}`)) {
            reached(name, 3);
            mark(`${name}Article:${id}`);
          }
        }
      }
      if (/^[a-z]+:profile$/.test(key) && after(`profileTarget:${key}`)) {
        reached('author', 2);
        mark(`profile:${id}`);
      }
      continue;
    }
    if (row.eventName === 'blog_diagnostic') {
      const diagnosticId = String(p.action_id);
      if (diagnosed.has(diagnosticId)) continue;
      diagnosed.add(diagnosticId);
      const k = `${p.kind}|${p.feature}`;
      const item = signals.get(k) ?? {
        kind: String(p.kind),
        feature: String(p.feature),
        events: 0,
      };
      item.events++;
      signals.set(k, item);
      continue;
    }
    if (row.eventName === 'game_round_summary') {
      game = true;
      clear ||= full(p);
      reached('gameGuide', 1);
      if (!times.has(`hit:${round}`)) {
        mark(`hit:${round}`);
        if (after(`available:${id}`)) {
          reached('game', 2);
          mark(`exposedHit:${round}`);
        }
      }
      if (full(p) && times.has(`exposedHit:${round}`)) reached('game', 3);
      continue;
    }
    if (row.eventName === 'blog_interaction') {
      action = true;
      switch (p.action) {
        case 'featured':
        case 'topic':
        case 'atlas_preview':
          if (after(`home:${id}`) && target) {
            reached('home', 2);
            mark(`homeTarget:${target}`);
          }
          break;
        case 'search':
          reached('search', 1);
          mark(`search:${id}`);
          break;
        case 'search_click': {
          const seq = searchSequences.get(`${id}|${t}`);
          const ordered =
            seq !== undefined && typeof p.action_seq === 'number' && seq < p.action_seq;
          if (target && (after(`search:${id}`) || ordered)) {
            reached('search', 2);
            mark(`searchTarget:${target}`);
          }
          break;
        }
        case 'profile':
          if (onArticle && target) mark(`profileTarget:${target}`);
          break;
        case 'project':
        case 'contact':
          intent = true;
          contact ||= p.action === 'contact';
          if (after(`profile:${id}`)) reached('author', 3);
          break;
        case 'game_guide':
          if (target && after(`hit:${round}`)) {
            reached('gameGuide', 2);
            mark(`gameGuideTarget:${target}`);
          }
          break;
      }
    }
    if (row.eventName === 'page_summary')
      scroll ||= p.scrolled === true || Number(p.zoom_count) > 0 || Number(p.drag_count) > 0;
    if (onArticle && (p.action === 'copy' || qualifies(p))) {
      reached('continueReading', 2);
      mark(`read:${key}`);
      for (const name of ['home', 'search', 'gameGuide'] as const) {
        if (after(`${name}Article:${id}`)) reached(name, 4);
      }
    }
  }
  const read = stages.continueReading >= 2;
  const suspicious = !action && !scroll && !game && rapidTraversal(notes);
  const tier = intent
    ? 'highIntent'
    : read || game
      ? 'engaged'
      : pageCount > 1 || action || scroll
        ? 'exploring'
        : 'brief';
  const entry = landing && pages.get(page(landing));
  return {
    tier,
    stages,
    signals,
    suspicious,
    read,
    game,
    clear,
    contact,
    source: {
      channel: String(entry?.entry_channel ?? 'unknown'),
      domain: String(entry?.entry_domain ?? 'unknown'),
      source: allowed(sources, landing?.utmSource),
      medium: allowed(media, landing?.utmMedium),
    },
  };
}

export function summarizeBehavior(
  timeline: TelemetryRow[],
  latest: TelemetryRow[],
  accessType?: string,
) {
  const tiers = { brief: 0, exploring: 0, engaged: 0, highIntent: 0 };
  const funnels = (Object.keys(paths) as Path[]).map(name => ({
    name,
    steps: paths[name].map(step => ({ step, visits: 0, lost: 0, lostWithSignal: 0 })),
  }));
  const sourceCounts = {
    visits: 0,
    engagedVisits: 0,
    readVisits: 0,
    gameVisits: 0,
    fullClearVisits: 0,
    contactVisits: 0,
    suspiciousVisits: 0,
  };
  const groups = new Map<string, typeof sourceCounts & ReturnType<typeof inspect>['source']>();
  const signals = new Map<
    string,
    { kind: string; feature: string; events: number; visits: number }
  >();
  const pages = new Map(
    latest.filter(r => r.eventName === 'page_summary').map(r => [page(r), r.properties]),
  );
  const confirmedPages =
    accessType && new Set(timeline.filter(r => r.eventName !== 'pageview').map(page));
  const visits = new Map<string, TelemetryRow[]>();
  let suspiciousVisits = 0;
  for (const r of timeline.sort((a, b) => time(a) - time(b))) {
    if (!r.visitId || r.eventName === 'game_config_summary') continue;
    if (confirmedPages && r.eventName === 'pageview') {
      // Only legacy PV without an explicit classification need same-page evidence.
      const declared = r.properties.access_type;
      if (declared === undefined ? !confirmedPages.has(page(r)) : declared !== accessType) continue;
    }
    const key = visit(r);
    const list = visits.get(key) ?? [];
    list.push(r);
    visits.set(key, list);
  }
  for (const items of visits.values()) {
    const v = inspect(items, pages);
    tiers[v.tier]++;
    suspiciousVisits += Number(v.suspicious);
    const key = JSON.stringify(v.source);
    const group = groups.get(key) ?? { ...v.source, ...sourceCounts };
    group.visits++;
    group.engagedVisits += Number(v.tier === 'engaged' || v.tier === 'highIntent');
    group.readVisits += Number(v.read);
    group.gameVisits += Number(v.game);
    group.fullClearVisits += Number(v.clear);
    group.contactVisits += Number(v.contact);
    group.suspiciousVisits += Number(v.suspicious);
    groups.set(key, group);
    for (const [key, item] of v.signals) {
      const count = signals.get(key) ?? { ...item, events: 0, visits: 0 };
      count.visits++;
      count.events += item.events;
      signals.set(key, count);
    }
    for (const { name, steps } of funnels) {
      const depth = v.stages[name];
      for (let i = 0; i < depth; i++) steps[i].visits++;
      if (depth && depth < steps.length) {
        steps[depth].lost++;
        if ([...v.signals.values()].some(s => related[name].includes(s.feature)))
          steps[depth].lostWithSignal++;
      }
    }
  }
  return {
    visits: visits.size,
    tiers,
    suspiciousVisits,
    sources: [...groups.values()],
    funnels,
    signals: [...signals.values()],
  };
}
