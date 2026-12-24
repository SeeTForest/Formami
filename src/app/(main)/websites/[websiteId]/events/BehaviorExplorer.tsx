import { useState } from 'react';
import { useApi, useDateParameters } from '@/components/hooks';
import { explorerConfigSchema } from '@/lib/behavior-explorer';
import type { ExplorerConfig, ExplorerResult } from '@/lib/behavior-explorer-types';
import { getItem, setItem } from '@/lib/storage';
import styles from './Explorer.module.css';
import { ExplorerEditor, newStep } from './ExplorerEditor';
import { ExplorerResults } from './ExplorerResults';

type Analysis = {
  sample: 'natural' | 'marked' | 'all';
  accessType: 'all' | 'manual' | 'automated' | 'unknown';
  config: ExplorerConfig;
};
type Saved = Analysis & { name: string };

function initial(mode: ExplorerConfig['mode']): ExplorerConfig {
  return {
    mode,
    steps: mode === 'objects' ? [newStep()] : [newStep(), newStep()],
    objectKeys: [],
    groupBy: [],
  };
}

function invalid(c: ExplorerConfig, zh: boolean) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const blank = (value: string) => !value?.trim();
  if (c.steps.some(s => blank(s.event)))
    return t('请为每一步选择事件。', 'Select an event for every step.');
  if (
    c.steps.some(s =>
      s.conditions.some(
        cond =>
          blank(cond.field) ||
          (!['missing', 'exists'].includes(cond.op) && blank(cond.otherField ?? cond.value)),
      ),
    )
  )
    return t('请补全条件字段和比较内容。', 'Complete the condition fields and comparison values.');
  if (
    c.steps.some(s =>
      s.conditions.some(
        cond =>
          ['gt', 'gte', 'lt', 'lte'].includes(cond.op) &&
          !cond.otherField &&
          !Number.isFinite(Number(cond.value)),
      ),
    )
  )
    return t(
      '大小比较需要数值，请输入数字或改为比较字段。',
      'Enter a number for ordered comparisons or compare with another field.',
    );
  if (c.steps.some(s => s.match && (blank(s.match.field) || blank(s.match.previousField))))
    return t('请填写关联步骤两侧的字段。', 'Choose both fields for each step link.');
  if (c.lookup && [c.lookup.event, c.lookup.key, c.lookup.sequence].some(blank))
    return t(
      '请补全来源事件、关联键和来源序号。',
      'Complete the source event, shared key and source sequence.',
    );
  if (
    [c.objectKeys, c.groupBy].some(
      keys => keys.some(blank) || new Set(keys.map(k => k.trim())).size !== keys.length,
    )
  )
    return t(
      '对象键和分组各自不能留空或重复，请移除不用的字段。',
      'Remove blank or duplicate fields within each list.',
    );
  if (blank(c.numerator) !== blank(c.denominator))
    return t('请同时填写进度分子和分母。', 'Provide both a numerator and a denominator.');
  const parsed = explorerConfigSchema.safeParse(c);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue.path[0] === 'groupBy')
      return t(
        '请选择分类字段分组，不能使用标识符或敏感字段。',
        'Group by a category. Identifiers and sensitive fields are not allowed.',
      );
    if (issue.path.at(-1) === 'event')
      return t('事件名最多 50 个字符。', 'Event names are limited to 50 characters.');
    if (issue.path[0] === 'durationUnit')
      return t('耗时单位最多 24 个字符。', 'Duration units are limited to 24 characters.');
    return t(
      '字段名最多 100 个字符，仅支持英文字母、数字、下划线、点、短横线和 $。比较值最多 500 个字符。',
      'Use up to 100 letters, digits, underscores, dots, hyphens or $ for fields and up to 500 characters for values.',
    );
  }
}

function readSaved(key: string): Saved[] {
  try {
    const items = getItem(key);
    if (!Array.isArray(items)) return [];
    return items.flatMap(item => {
      const parsed = explorerConfigSchema.safeParse(item?.config);
      if (
        !parsed.success ||
        typeof item?.name !== 'string' ||
        !['natural', 'marked', 'all'].includes(item.sample) ||
        !['all', 'manual', 'automated', 'unknown'].includes(item.accessType)
      )
        return [];
      return [
        { name: item.name, config: parsed.data, sample: item.sample, accessType: item.accessType },
      ];
    });
  } catch {
    return [];
  }
}

export function BehaviorExplorer({
  websiteId,
  userId,
  zh,
}: {
  websiteId: string;
  userId: string;
  zh: boolean;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const storageKey = `formami.explorer.v1.${userId}.${websiteId}`;
  const [saved, setSaved] = useState(() => readSaved(storageKey));
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [otherDraft, setOtherDraft] = useState<{ config: ExplorerConfig; name: string }>();
  const [analysis, setAnalysis] = useState<Analysis>({
    sample: 'natural',
    accessType: 'all',
    config: initial('objects'),
  });
  const { sample, accessType, config } = analysis;
  const { get, useQuery } = useApi();
  const { startAt, endAt } = useDateParameters();
  const base = `/websites/${websiteId}`;
  // The chart's global filters are not supported here, including for suggestions.
  const queryKey = ['explorer', userId, websiteId, startAt, endAt];
  const properties = useQuery<{ eventName: string | null; propertyName: string }[]>({
    queryKey: [...queryKey, 'properties'],
    queryFn: () => get(`${base}/event-data/properties`, { startAt, endAt }),
    retry: false,
  });
  const names = useQuery<{ x: string }[]>({
    queryKey: [...queryKey, 'events'],
    queryFn: () => get(`${base}/metrics`, { type: 'event', startAt, endAt, limit: 500 }),
    retry: false,
  });
  const events = [
    ...new Set(
      [
        '$pageview',
        ...(names.data ?? []).map(row => row.x),
        ...(properties.data ?? []).map(row => row.eventName),
      ].filter(Boolean),
    ),
  ];
  const exists = saved.some(item => item.name === name.trim());

  function change(next: Partial<Analysis>) {
    setAnalysis({ ...analysis, ...next });
    setNotice('');
  }
  function store(remove: boolean) {
    const label = name.trim();
    const error = invalid(config, zh);
    if (!label) return setNotice(t('请给配置命名。', 'Enter a name.'));
    if (!remove && error) return setNotice(error);
    if (
      remove &&
      !window.confirm(t('删除本机保存的配置？', 'Delete this saved setup from this browser?'))
    )
      return;
    const items = readSaved(storageKey).filter(item => item.name !== label);
    if (!remove) items.push({ name: label, config, accessType, sample });
    try {
      setItem(storageKey, items);
      setSaved(items);
      setName(remove ? '' : label);
      setNotice(
        remove
          ? t('已删除配置。', 'Setup deleted.')
          : t('已在本机保存。', 'Saved in this browser.'),
      );
    } catch {
      setNotice(
        t(
          '本机存储不可用，请检查浏览器设置。',
          'Storage unavailable. Check your browser settings.',
        ),
      );
    }
  }

  return (
    <div className={styles.root}>
      <div className={styles.line}>
        <div className={styles.switcher}>
          {(['objects', 'funnel'] as const).map(mode => (
            <button
              type="button"
              key={mode}
              aria-pressed={mode === config.mode}
              onClick={() => {
                if (mode === config.mode) return;
                setOtherDraft({ config, name });
                if (otherDraft?.config.mode === mode) {
                  change({ config: otherDraft.config });
                  setName(otherDraft.name);
                  return;
                }
                const next = initial(mode);
                const { event, conditions } = config.steps[0];
                next.steps[0] = { event, conditions };
                change({ config: { ...next, groupBy: config.groupBy, lookup: config.lookup } });
                setName('');
              }}
            >
              {mode === 'objects'
                ? t('对象进度', 'Object progress')
                : t('有序漏斗', 'Ordered funnel')}
            </button>
          ))}
        </div>
        <label>
          {t('复用配置', 'Saved setups')}
          <select
            value=""
            onChange={e => {
              const item = saved.find(row => row.name === e.target.value);
              if (item) {
                if (item.config.mode !== config.mode) setOtherDraft({ config, name });
                change({ config: item.config, accessType: item.accessType, sample: item.sample });
                setName(item.name);
              }
            }}
          >
            <option value="">
              {saved.length
                ? t('选择本机配置', 'Load a saved setup')
                : t('本机暂无配置', 'No saved setups')}
            </option>
            {saved.map(item => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        {config.mode === 'objects'
          ? t(
              '按对象合并多条记录，查看最新进度与耗时。',
              'Combine records per object to see the latest progress and duration.',
            )
          : t(
              '按访问统计依次完成各步骤的次数和流失。',
              'Count visits that reach each step in order and see where they drop off.',
            )}
      </p>
      <div className={styles.grid}>
        <label>
          {t('样本范围', 'Sample')}
          <select
            value={sample}
            onChange={e => change({ sample: e.target.value as Analysis['sample'] })}
          >
            <option value="natural">
              {t('排除测试，保留未标记记录', 'Exclude tests, include unmarked')}
            </option>
            <option value="marked">{t('仅明确标记为非测试', 'Explicitly non-test only')}</option>
            <option value="all">{t('全部，包含测试', 'All, including tests')}</option>
          </select>
        </label>
        <label>
          {t('访问类型', 'Access type')}
          <select
            value={accessType}
            onChange={e => change({ accessType: e.target.value as Analysis['accessType'] })}
          >
            <option value="all">{t('全部访问', 'All access types')}</option>
            <option value="manual">{t('手动', 'Manual')}</option>
            <option value="automated">{t('自动化', 'Automated')}</option>
            <option value="unknown">{t('未知', 'Unknown')}</option>
          </select>
        </label>
      </div>
      <p>
        {t(
          '仅使用本站当前日期范围和下方分析条件，其他标签页的筛选不生效。手动标记不能证明是真人访问。',
          'Uses this site’s date range and explorer settings only. Other tab filters do not apply. Manual access does not establish human identity.',
        )}
      </p>
      {(properties.isError || names.isError) && (
        <p role="status">
          {t(
            '部分建议暂不可用，可直接输入事件名或字段。',
            'Some suggestions are unavailable. You can still type names directly.',
          )}
        </p>
      )}
      <ExplorerEditor
        zh={zh}
        config={config}
        onChange={config => change({ config })}
        events={events}
        properties={properties.data ?? []}
      />
      <div className={styles.line}>
        <label>
          {t('配置名称', 'Setup name')}
          <input
            maxLength={80}
            value={name}
            onChange={e => {
              setName(e.target.value);
              setNotice('');
            }}
            placeholder={t('可选，仅保存在当前浏览器', 'Optional, saved in this browser')}
          />
        </label>
        <button type="button" onClick={() => store(false)}>
          {exists ? t('更新配置', 'Update setup') : t('保存配置', 'Save setup')}
        </button>
        {exists && (
          <button type="button" onClick={() => store(true)}>
            {t('删除配置', 'Delete setup')}
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {/* The date picker includes its last millisecond. The explorer window excludes its end.
        Remount on edits so a late response cannot replace results for a new configuration. */}
      <RunAnalysis
        key={JSON.stringify([startAt, endAt, analysis])}
        zh={zh}
        analysis={analysis}
        url={`${base}/behavior-explorer`}
        startAt={startAt}
        endAt={endAt + 1}
      />
    </div>
  );
}

function RunAnalysis({
  zh,
  analysis,
  url,
  startAt,
  endAt,
}: {
  zh: boolean;
  analysis: Analysis;
  url: string;
  startAt: number;
  endAt: number;
}) {
  const { post } = useApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ExplorerResult>();
  const t = (cn: string, en: string) => (zh ? cn : en);
  async function run() {
    const validation = invalid(analysis.config, zh);
    if (validation) return setError(validation);
    if (endAt <= startAt || endAt - startAt > 366 * 86400000)
      return setError(
        t('请选择不超过 366 天的日期范围。', 'Select a date range of at most 366 days.'),
      );
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const data = await post(url, { startAt, endAt, ...analysis });
      if (!data?.total || !data.quality) throw new Error();
      setResult(data);
    } catch (err) {
      const { status, code } = err as { status?: number; code?: string };
      if (code === 'behavior-explorer-association-capacity')
        return setError(
          t(
            '关联组合过多，请缩短日期范围或减少关联。',
            'Too many associations. Shorten the date range or simplify links.',
          ),
        );
      setError(
        status === 413 || code === 'behavior-explorer-window-capacity'
          ? t(
              '所选事件超过 20,000 条，请缩短日期范围。',
              'More than 20,000 events. Shorten the date range.',
            )
          : status === 403 || status === 401
            ? t(
                '请登录并确认拥有事件明细读取权限。',
                'Sign in with permission to read event details.',
              )
            : status === 400
              ? t(
                  '配置无效，请核对事件、字段和条件。',
                  'Check the event names, fields and conditions.',
                )
              : t(
                  '分析暂不可用，请缩短日期范围或重试。',
                  'Analysis unavailable. Shorten the date range or retry.',
                ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div>
        <button className={styles.primary} type="button" disabled={busy} onClick={run}>
          {busy ? t('分析中…', 'Running…') : t('运行分析', 'Run analysis')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && <ExplorerResults config={analysis.config} result={result} zh={zh} />}
    </>
  );
}
