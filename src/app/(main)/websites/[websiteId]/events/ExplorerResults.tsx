import type { ExplorerConfig, ExplorerResult } from '@/lib/behavior-explorer-types';
import styles from './Explorer.module.css';

export function ExplorerResults({
  config,
  result,
  zh,
}: {
  config: ExplorerConfig;
  result: ExplorerResult;
  zh: boolean;
}) {
  const { total, quality, details, groups, groupCount } = result;
  const { numerator, duration, groupBy, steps } = config;
  const objects = config.mode === 'objects';
  const t = (cn: string, en: string) => (zh ? cn : en);
  const fmt = new Intl.NumberFormat(zh ? 'zh-CN' : 'en-US', { maximumFractionDigits: 3 });
  const percent = (n: number, d: number) =>
    d > 0 && n != null && n <= d ? `${fmt.format((n / d) * 100)}%` : '—';
  const unit = duration ? config.durationUnit || t('原始单位', 'raw units') : '';
  const time = (value: number | null) => (value == null ? '—' : `${fmt.format(value)} ${unit}`);
  const bucketLabels = ['0–<25%', '25–<50%', '50–<75%', '75–<100%', '100%', t('未知', 'Unknown')];
  const rate = t('总转化率', 'Overall conversion');
  const operators = {
    eq: '=',
    ne: '≠',
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    exists: t('存在', 'exists'),
    missing: t('不存在', 'missing'),
  };
  function summary(step: ExplorerConfig['steps'][number]) {
    const rules = step.conditions.map(({ field, op, value, otherField }) =>
      [field, operators[op], otherField ?? value].filter(Boolean).join(' '),
    );
    if (step.firstBy) rules.unshift(t('首次 · ', 'First · ') + step.firstBy);
    if (step.match) {
      const { field, previousField, step: index } = step.match;
      rules.push(`${field} = #${index + 1}.${previousField}`);
    }
    if (step.allowSame) rules.push(t('可共用上步记录', 'Same record allowed'));
    return rules.join(' · ');
  }
  const small = (n: number) =>
    n > 0 && n < 10 ? <small>{t('小样本', 'Small sample')}</small> : null;
  const visits = t('访问数', 'Visits');
  const repeated = t('含多个对象的访问', 'Visits with multiple objects');
  const count = t('对象数', 'Objects');
  const mean = t('平均耗时', 'Mean duration');
  const dims = (values: (string | null)[]) =>
    values.map((value, i) => <td key={i}>{value ?? t('缺失', 'Missing')}</td>);
  const headings = groupBy.map(key => <th key={key}>{key}</th>);
  const last = total.steps.at(-1);
  return (
    <section className={styles.results} aria-label={t('分析结果', 'Results')}>
      <div className={styles.line}>
        <h3>{t('分析结果', 'Results')}</h3>
        <span>
          {t('输入记录', 'Input records')} {fmt.format(quality.rows)}
        </span>
      </div>
      {!total.count ? (
        <div className={styles.card} role="status">
          <strong>{t('没有匹配的数据', 'No matching data')}</strong>
          <p>
            {quality.rows
              ? t(
                  '请检查条件、对象键和序号，或放宽第一步条件。',
                  'Check the object keys, sequence or conditions on the first step.',
                )
              : t(
                  '请检查事件名、样本范围或扩大日期范围。',
                  'Check event names and sample scope, or widen the date range.',
                )}
          </p>
        </div>
      ) : (
        <>
          <div className={styles.metrics}>
            <div>
              {objects ? count : t('进入漏斗的访问', 'Entering visits')}
              <b>{fmt.format(total.count)}</b>
              {small(total.count)}
            </div>
            {objects ? (
              <>
                <div>
                  {visits}
                  <b>{fmt.format(total.visits)}</b>
                  {small(total.visits)}
                </div>
                {config.objectKeys.length > 0 && (
                  <div>
                    {repeated}
                    <b>{fmt.format(total.repeatVisits)}</b>
                    {percent(total.repeatVisits, total.visits)}
                  </div>
                )}
                {duration && (
                  <div>
                    {mean}
                    <b>{time(total.durationMean)}</b>n = {total.durationCount}{' '}
                    {small(total.durationCount)}
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  {t('完成访问', 'Completions')}
                  <b>{fmt.format(last)}</b>
                </div>
                <div>
                  {rate}
                  <b>{percent(last, total.count)}</b>
                </div>
              </>
            )}
          </div>
          <p>
            {t(
              '少于 10 个样本时，比例和平均值仅供参考。',
              'Treat rates and averages based on fewer than 10 observations with caution.',
            )}
          </p>
          {objects && numerator && (
            <div className={styles.block}>
              <strong>
                {t('进度分布', 'Progress distribution')} · {numerator} / {config.denominator}
              </strong>
              {total.distribution.map((n, i) => (
                <div className={styles.bar} key={bucketLabels[i]}>
                  <span>{bucketLabels[i]}</span>
                  <progress max={total.count} value={n} aria-label={bucketLabels[i]} />
                  <span>
                    {n} · {percent(n, total.count)}
                  </span>
                </div>
              ))}
            </div>
          )}
          {!objects && (
            <div className={styles.scroll}>
              <table>
                <thead>
                  <tr>
                    <th>{t('步骤', 'Step')}</th>
                    <th>{visits}</th>
                    <th>{t('相对首步', 'From start')}</th>
                    <th>{t('上步转化率', 'Step conversion')}</th>
                    <th>{t('上步流失', 'Dropped')}</th>
                  </tr>
                </thead>
                <tbody>
                  {total.steps.map((n, i) => (
                    <tr key={i}>
                      <th>
                        {i + 1} · {steps[i].event}
                        <div className={styles.rules}>{summary(steps[i])}</div>
                      </th>
                      <td>
                        {fmt.format(n)} {small(n)}
                      </td>
                      <td>
                        <progress aria-label={steps[i].event} max={total.count} value={n} />{' '}
                        {percent(n, total.count)}
                      </td>
                      <td>{i ? percent(n, total.steps[i - 1]) : '—'}</td>
                      <td>{i ? total.steps[i - 1] - n : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {groups.length > 0 && groupBy.length > 0 && (
            <>
              <strong>
                {t('分组结果', 'Groups')} · {groups.length} / {groupCount}
              </strong>
              <p>
                {t(
                  '一次访问可能进入多个分组，分组访问数不能直接相加。',
                  'A visit may appear in multiple groups. Use the overall visit count for totals.',
                )}
              </p>
              <div className={styles.scroll}>
                <table>
                  <thead>
                    <tr>
                      {headings}
                      {objects ? (
                        <>
                          <th>{count}</th>
                          <th>{visits}</th>
                          {config.objectKeys.length > 0 && <th>{repeated}</th>}
                          {duration && <th>{mean} (n)</th>}
                          {numerator && bucketLabels.map(label => <th key={label}>{label}</th>)}
                        </>
                      ) : (
                        <>
                          {steps.map((s, i) => (
                            <th key={i}>
                              {i + 1} · {s.event}
                            </th>
                          ))}
                          <th>{rate}</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group, i) => (
                      <tr key={i}>
                        {dims(group.dimensions)}
                        {objects ? (
                          <>
                            <td>
                              {group.count} {small(group.count)}
                            </td>
                            <td>{group.visits}</td>
                            {config.objectKeys.length > 0 && <td>{group.repeatVisits}</td>}
                            {duration && (
                              <td>
                                {time(group.durationMean)} ({group.durationCount}){' '}
                                {small(group.durationCount)}
                              </td>
                            )}
                            {numerator && group.distribution.map((n, j) => <td key={j}>{n}</td>)}
                          </>
                        ) : (
                          <>
                            {group.steps.map((n, j) => (
                              <td key={j}>{n}</td>
                            ))}
                            <td>
                              {percent(group.steps.at(-1), group.count)} {small(group.count)}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {objects && details.length > 0 && (
            <details open>
              <summary>
                {t('对象明细', 'Object details')} · {details.length} / {total.count}
              </summary>
              <p>
                {t(
                  '序号仅用于本次展示，不是原始对象标识。',
                  'Row numbers apply to this result only. Object identifiers are hidden.',
                )}
              </p>
              <div className={styles.scroll}>
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      {headings}
                      <th>{t('快照数', 'Snapshots')}</th>
                      {numerator && (
                        <>
                          <th>{numerator}</th>
                          <th>{config.denominator}</th>
                          <th>{t('进度', 'Progress')}</th>
                        </>
                      )}
                      {duration && <th>{t('耗时', 'Duration')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {details.map(row => (
                      <tr key={row.index}>
                        <th>{row.index}</th>
                        {dims(row.dimensions)}
                        <td>{row.snapshots}</td>
                        {numerator && (
                          <>
                            <td>{row.numerator ?? '—'}</td>
                            <td>{row.denominator ?? '—'}</td>
                            <td>{percent(row.numerator, row.denominator)}</td>
                          </>
                        )}
                        {duration && <td>{time(row.duration)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
      {quality.limited && (
        <p>
          {t(
            '分组或明细最多展示 100 行，汇总仍使用全部匹配数据。',
            'Groups or details are limited to 100 rows. Totals cover all matches.',
          )}
        </p>
      )}
      <p>
        {t('未标记测试状态', 'Unmarked sample')} {quality.unmarked} ·{' '}
        {t('访问类型未知', 'Unknown access')} {quality.unknownAccess} ·{' '}
        {t('键或序号缺失', 'Missing key or sequence')} {quality.missingKeys} ·{' '}
        {t('因快照冲突排除的对象', 'Objects excluded for conflicts')} {quality.conflicts}
      </p>
    </section>
  );
}
