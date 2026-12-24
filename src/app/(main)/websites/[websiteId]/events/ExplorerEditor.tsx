import { useId } from 'react';
import type {
  ExplorerCondition,
  ExplorerConfig,
  ExplorerStep,
} from '@/lib/behavior-explorer-types';
import styles from './Explorer.module.css';

type Field = { eventName: string | null; propertyName: string };
type Props = {
  zh: boolean;
  config: ExplorerConfig;
  onChange: (value: ExplorerConfig) => void;
  events: string[];
  properties: Field[];
};

export const newStep = (): ExplorerStep => ({ event: '', conditions: [] });

function replace<T>(list: T[], index: number, value: T) {
  return list.map((item, i) => (i === index ? value : item));
}

function removeStep(steps: ExplorerStep[], index: number) {
  return steps.flatMap((step, i) => {
    if (i === index) return [];
    const match = step.match;
    if (!match || match.step < index) return [step];
    // Never retarget a link to the step that slid into a deleted position.
    return [
      { ...step, match: match.step === index ? undefined : { ...match, step: match.step - 1 } },
    ];
  });
}

export function ExplorerEditor({ zh, config, onChange, events, properties }: Props) {
  const id = useId();
  const { mode, steps, lookup } = config;
  const objects = mode === 'objects';
  const t = (cn: string, en: string) => (zh ? cn : en);
  const patch = (partial: Partial<ExplorerConfig>) => onChange({ ...config, ...partial });
  const fieldList = (i: number) => `${id}-fields-${i}`;
  const fields = (event: string) => [
    ...new Set([
      '$path',
      '$referrer',
      ...properties.filter(p => (p.eventName || '$pageview') === event).map(p => p.propertyName),
    ]),
  ];
  const operators: Record<ExplorerCondition['op'], string> = {
    eq: t('等于', 'Equals'),
    ne: t('不等于', 'Does not equal'),
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    exists: t('存在', 'Exists'),
    missing: t('不存在', 'Missing'),
  };

  function field(
    label: string,
    value: string,
    update: (s: string) => void,
    index = 0,
    placeholder = t('选择或输入字段', 'Select or type a field'),
  ) {
    return (
      <label>
        {label}
        <input
          list={fieldList(index)}
          value={value ?? ''}
          onChange={e => update(e.target.value)}
          placeholder={placeholder}
        />
      </label>
    );
  }
  function multi(key: 'objectKeys' | 'groupBy', label: string, hint: string) {
    const values = config[key];
    return (
      <div className={styles.block}>
        <div className={styles.line}>
          <strong>{label}</strong>
          <button
            type="button"
            disabled={values.length >= 3}
            onClick={() => patch({ [key]: [...values, ''] })}
          >
            + {label}
          </button>
        </div>
        <p>{hint}</p>
        {values.map((value, i) => (
          <div className={styles.line} key={i}>
            {field(`${label} ${i + 1}`, value, v => patch({ [key]: replace(values, i, v) }))}
            <button
              type="button"
              aria-label={`${t('移除', 'Remove ') + label} ${i + 1}`}
              onClick={() => patch({ [key]: values.filter((_, n) => n !== i) })}
            >
              −
            </button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <>
      <datalist id={`${id}-events`}>
        {events.map(event => (
          <option key={event} value={event}>
            {event === '$pageview' ? t('页面浏览', 'Page view') : event}
          </option>
        ))}
      </datalist>
      {steps.map((step, i) => {
        const update = (changes: Partial<ExplorerStep>) =>
          patch({ steps: replace(steps, i, { ...step, ...changes }) });
        const { conditions, match } = step;
        return (
          <section className={styles.card} key={i}>
            <datalist id={fieldList(i)}>
              {[...new Set([...fields(step.event), ...(lookup ? fields(lookup.event) : [])])].map(
                f => (
                  <option key={f} value={f} />
                ),
              )}
            </datalist>
            <div className={styles.line}>
              <label>
                {objects
                  ? t('事件', 'Event')
                  : t('步骤 ', 'Step ') + (i + 1) + t(' · 事件', ' · Event')}
                <input
                  value={step.event}
                  list={`${id}-events`}
                  placeholder={t('选择或输入事件名', 'Select or type an event')}
                  onChange={e => update({ event: e.target.value })}
                />
              </label>
              <button type="button" onClick={() => update({ event: '$pageview' })}>
                {t('页面浏览', 'Page view')}
              </button>
              <button
                type="button"
                disabled={conditions.length >= 8}
                onClick={() =>
                  update({ conditions: [...conditions, { field: '', op: 'eq', value: '' }] })
                }
              >
                + {t('条件', 'Condition')}
              </button>
              {i > 0 && steps.length > 2 && (
                <button type="button" onClick={() => patch({ steps: removeStep(steps, i) })}>
                  {t('移除步骤', 'Remove step')}
                </button>
              )}
            </div>
            {conditions.length > 0 && (
              <p>
                {objects
                  ? t(
                      '取每个对象的最新记录后，要求全部条件成立。',
                      'Apply all conditions to the latest record of each object.',
                    )
                  : t('同一条记录须满足全部条件。', 'All conditions must match one record.')}
              </p>
            )}
            {conditions.map((condition, n) => {
              const operand = condition.op !== 'exists' && condition.op !== 'missing';
              const compare = condition.otherField !== undefined;
              const change = (next: ExplorerCondition) =>
                update({ conditions: replace(conditions, n, next) });
              return (
                <div key={n} className={styles.line}>
                  {field(
                    t('条件字段', 'Condition field'),
                    condition.field,
                    v => change({ ...condition, field: v }),
                    i,
                  )}
                  <label>
                    {t('运算符', 'Operator')}
                    <select
                      value={condition.op}
                      onChange={e => {
                        const op = e.target.value as ExplorerCondition['op'];
                        change(
                          op === 'exists' || op === 'missing'
                            ? { field: condition.field, op }
                            : {
                                field: condition.field,
                                op,
                                ...(compare
                                  ? { otherField: condition.otherField }
                                  : { value: condition.value ?? '' }),
                              },
                        );
                      }}
                    >
                      {Object.entries(operators).map(([op, label]) => (
                        <option key={op} value={op}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {operand && (
                    <>
                      <label>
                        {t('比较方式', 'Compare with')}
                        <select
                          value={compare ? 'field' : 'value'}
                          onChange={e =>
                            change({
                              field: condition.field,
                              op: condition.op,
                              ...(e.target.value === 'field' ? { otherField: '' } : { value: '' }),
                            })
                          }
                        >
                          <option value="value">{t('固定值', 'Value')}</option>
                          <option value="field">{t('同一记录的字段', 'Another field')}</option>
                        </select>
                      </label>
                      {compare ? (
                        field(
                          t('比较字段', 'Other field'),
                          condition.otherField,
                          v => change({ ...condition, otherField: v }),
                          i,
                        )
                      ) : (
                        <label>
                          {t('比较值', 'Value')}
                          <input
                            value={condition.value ?? ''}
                            onChange={e => change({ ...condition, value: e.target.value })}
                          />
                        </label>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => update({ conditions: conditions.filter((_, j) => j !== n) })}
                  >
                    {t('移除条件', 'Remove condition')}
                  </button>
                </div>
              );
            })}
            {!objects && (
              <div className={styles.line}>
                {field(
                  t('仅取首次记录的对象键（可选）', 'First occurrence key (optional)'),
                  step.firstBy,
                  v => update({ firstBy: v || undefined }),
                  i,
                  t('留空使用全部记录', 'All records by default'),
                )}
                <p>
                  {t(
                    '在本次访问和日期范围内，每个键只检查该事件的首条记录，再判断条件与顺序。',
                    'Check only the first event per key within the visit and date range, before conditions and ordering.',
                  )}
                </p>
              </div>
            )}
            {i > 0 && (
              <>
                <div className={styles.line}>
                  <label>
                    {t('关联前序步骤', 'Link to earlier step')}
                    <select
                      value={match?.step ?? ''}
                      onChange={e =>
                        update({
                          match:
                            e.target.value === ''
                              ? undefined
                              : {
                                  step: Number(e.target.value),
                                  field: match?.field ?? '',
                                  previousField: '',
                                },
                        })
                      }
                    >
                      <option value="">{t('仅要求同一次访问', 'Same visit only')}</option>
                      {steps.slice(0, i).map((s, j) => (
                        <option key={j} value={j}>
                          {j + 1} · {s.event}
                        </option>
                      ))}
                    </select>
                  </label>
                  {match && (
                    <>
                      {field(
                        t('本步字段', 'Current field'),
                        match.field,
                        v => update({ match: { ...match, field: v } }),
                        i,
                      )}
                      {field(
                        t('等于前序字段', 'Equals earlier field'),
                        match.previousField,
                        v => update({ match: { ...match, previousField: v } }),
                        match.step,
                      )}
                    </>
                  )}
                </div>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={!!step.allowSame}
                    onChange={e => update({ allowSame: e.target.checked })}
                  />
                  {t(
                    '允许同一条记录同时完成上一步和本步',
                    'Allow the same record to complete the previous and current steps',
                  )}
                </label>
              </>
            )}
          </section>
        );
      })}
      {!objects && steps.length < 8 && (
        <div>
          <button type="button" onClick={() => patch({ steps: [...steps, newStep()] })}>
            + {t('添加步骤', 'Add step')}
          </button>
        </div>
      )}
      <div className={styles.block}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={!!lookup}
            onChange={e =>
              patch({ lookup: e.target.checked ? { event: '', key: '', sequence: '' } : undefined })
            }
          />
          {t('关联最新属性', 'Link latest properties')}
        </label>
        <p>
          {t(
            '在同一次访问内，按相同键查找序号最大的记录，只补齐其他事件缺失的属性，保留原事件时间。',
            'Within a visit, use the highest sequence for the same key to fill missing fields on other events. Event times stay unchanged.',
          )}
        </p>
        {lookup && (
          <div className={styles.line}>
            <datalist id={fieldList(-1)}>
              {fields(lookup.event).map(f => (
                <option key={f} value={f} />
              ))}
            </datalist>
            <label>
              {t('来源事件', 'Source event')}
              <input
                list={`${id}-events`}
                value={lookup.event}
                onChange={e => patch({ lookup: { ...lookup, event: e.target.value } })}
              />
            </label>
            {field(
              t('关联键', 'Shared key'),
              lookup.key,
              v => patch({ lookup: { ...lookup, key: v } }),
              -1,
            )}
            {field(
              t('来源序号', 'Source sequence'),
              lookup.sequence,
              v => patch({ lookup: { ...lookup, sequence: v } }),
              -1,
            )}
          </div>
        )}
      </div>
      <div className={styles.grid}>
        {objects &&
          multi(
            'objectKeys',
            t('对象键', 'Object key'),
            t(
              '留空按访问计数。最多选 3 个字段，在每次访问内组合识别对象。',
              'Leave empty for one object per visit. Combine up to 3 fields within a visit.',
            ),
          )}
        {multi(
          'groupBy',
          t('分组字段', 'Group by'),
          objects
            ? t(
                '按最新记录的分类分组，最多 3 个字段。请勿使用标识符。',
                'Choose up to 3 categories on the latest record. Avoid identifiers.',
              )
            : t(
                '按第一步的分类分组，最多 3 个字段。请勿使用标识符。',
                'Choose up to 3 categories from the first step. Avoid identifiers.',
              ),
        )}
      </div>
      {objects && (
        <div className={styles.block}>
          <strong>{t('进度和耗时（可选）', 'Progress and duration (optional)')}</strong>
          <div className={styles.line}>
            {field(
              t('累计序号', 'Sequence'),
              config.sequence,
              v => patch({ sequence: v || undefined }),
              0,
              t('留空按最新时间', 'Latest time by default'),
            )}
            {field(t('进度分子', 'Numerator'), config.numerator, v =>
              patch({ numerator: v || undefined }),
            )}
            {field(t('进度分母', 'Denominator'), config.denominator, v =>
              patch({ denominator: v || undefined }),
            )}
            {field(t('耗时字段', 'Duration field'), config.duration, v =>
              patch({
                duration: v || undefined,
                durationUnit: v ? config.durationUnit : undefined,
              }),
            )}
            <label>
              {t('耗时单位', 'Duration unit')}
              <input
                disabled={!config.duration}
                value={config.durationUnit ?? ''}
                placeholder={t('例如 ms', 'e.g. ms')}
                onChange={e => patch({ durationUnit: e.target.value || undefined })}
              />
            </label>
          </div>
          <p>
            {t(
              '填写序号后取最大整数序号。进度按分子 ÷ 分母计算，耗时保持原值，单位仅用于展示。',
              'Highest integer sequence wins. Progress is numerator divided by denominator. Duration units label raw values without conversion.',
            )}
          </p>
        </div>
      )}
    </>
  );
}
