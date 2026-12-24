import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { analyzeBehavior, explorerConfigSchema } from '@/lib/behavior-explorer';
import type { ExplorerConfig, ExplorerRow } from '@/lib/behavior-explorer-types';
import { BehaviorExplorer } from './BehaviorExplorer';

const api = vi.hoisted(() => ({ post: vi.fn(), range: { startAt: 1, endAt: 99 } }));
vi.mock('@/components/hooks', () => ({
  useDateParameters: () => api.range,
  useApi: () => ({
    post: api.post,
    useQuery: ({ queryKey }) => ({
      data:
        queryKey.at(-1) === 'events'
          ? [{ x: 'begin' }]
          : [{ eventName: 'update', propertyName: 'completed' }],
    }),
  }),
}));

function row(time: number, event: string, props: ExplorerRow['props']): ExplorerRow {
  return { time, event, props, visit: 'private-visit', synthetic: false, accessType: 'manual' };
}
function reply(rows: ExplorerRow[]) {
  api.post.mockImplementation(async (_, body: { config: ExplorerConfig }) =>
    analyzeBehavior(explorerConfigSchema.parse(body.config), rows),
  );
}
const fill = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const explorer = (userId = 'one', websiteId = 'site', zh = false) => (
  <BehaviorExplorer key={userId + websiteId} userId={userId} websiteId={websiteId} zh={zh} />
);
beforeEach(() => {
  localStorage.clear();
  api.post.mockReset();
  api.range.endAt = 99;
});

test('builds an object analysis using suggested fields and displays latest progress and repeat visits', async () => {
  const view = render(explorer());
  expect(
    screen.getByLabelText<HTMLInputElement>('Event').list.querySelector('option[value="begin"]'),
  ).toBeTruthy();
  fill('Event', 'update');
  click('+ Object key');
  fill('Object key 1', 'key');
  click('+ Group by');
  fill('Group by 1', 'category');
  fill('Sequence', 'seq');
  fill('Numerator', 'completed');
  expect(
    screen
      .getByLabelText<HTMLInputElement>('Numerator')
      .list.querySelector('option[value="completed"]'),
  ).toBeTruthy();
  click('Run analysis');
  expect(screen.getByRole('alert')).toHaveTextContent('denominator');
  expect(api.post).not.toHaveBeenCalled();
  fill('Denominator', 'target');
  fill('Duration field', 'elapsed');
  fill('Duration unit', 'ms');
  reply([
    row(1, 'update', { key: 'a', category: 'old', seq: 1, completed: 0, target: 2, elapsed: 10 }),
    row(2, 'update', { key: 'a', category: 'new', seq: 2, completed: 1, target: 2, elapsed: 20 }),
    row(3, 'update', { key: 'b', category: 'new', seq: 1, completed: 2, target: 2, elapsed: 40 }),
  ]);
  click('Run analysis');
  expect(await screen.findByText('30 ms')).toBeVisible();
  expect(
    screen.getByText(/Visits with multiple objects/, { selector: 'div' }).querySelector('b'),
  ).toHaveTextContent('1');
  expect(screen.getByText('20 ms')).toBeVisible();
  expect(screen.queryByText('old')).toBeNull();
  expect(screen.getAllByText('Small sample').length).toBeGreaterThan(0);
  expect(screen.getByRole('progressbar', { name: '50–<75%' })).toHaveValue(1);
  expect(api.post).toHaveBeenCalledWith(
    '/websites/site/behavior-explorer',
    expect.objectContaining({ startAt: 1, endAt: 100, accessType: 'all', sample: 'natural' }),
  );
  api.range.endAt = 199;
  view.rerender(explorer());
  expect(screen.queryByText('30 ms')).toBeNull();
});

test('links ordered steps, compares fields and fills missing properties from a later record', async () => {
  render(explorer('one', 'site', true));
  click('有序漏斗');
  fireEvent.click(screen.getAllByRole('button', { name: '页面浏览' })[0]);
  fill('步骤 2 · 事件', 'finish');
  fireEvent.click(screen.getAllByRole('button', { name: '+ 条件' })[1]);
  fill('条件字段', 'value');
  fill(/^比较方式/, 'field');
  fill('比较字段', 'target');
  fill(/^关联前序步骤/, '0');
  fill('本步字段', 'parent');
  fill('等于前序字段', 'key');
  fireEvent.click(screen.getByLabelText('关联最新属性'));
  fill('来源事件', 'metadata');
  fill('关联键', 'key');
  fill('来源序号', 'seq');
  click('+ 分组字段');
  fill('分组字段 1', 'category');
  reply([
    row(1, '$pageview', { key: 'a' }),
    row(2, 'finish', { parent: 'a', value: 3, target: 3 }),
    row(3, 'metadata', { key: 'a', seq: 1, category: 'linked' }),
  ]);
  click('运行分析');
  expect(await screen.findByText('linked')).toBeVisible();
  expect(screen.getByText('总转化率', { selector: 'div' }).querySelector('b')).toHaveTextContent(
    '100%',
  );
  const { config } = api.post.mock.calls[0][1];
  expect(config.steps[1]).toMatchObject({
    match: { step: 0, field: 'parent', previousField: 'key' },
    conditions: [{ field: 'value', op: 'eq', otherField: 'target' }],
  });
  expect(config.lookup).toEqual({ event: 'metadata', key: 'key', sequence: 'seq' });
  fireEvent.click(screen.getByRole('checkbox', { name: /允许同一条/ }));
  expect(screen.queryByText('linked')).toBeNull();
  click('运行分析');
  await screen.findByText('linked');
  expect(api.post.mock.calls[1][1].config.steps[1].allowSame).toBe(true);
});

test('isolates named setups by account and site, saves scope but no response or date', async () => {
  const view = render(explorer());
  fill('Event', 'update');
  fill(/^Sample/, 'marked');
  fill(/^Access type/, 'manual');
  fill('Setup name', 'Review');
  reply([row(1, 'update', {})]);
  click('Run analysis');
  await screen.findByText('Object details', { exact: false });
  click('Save setup');
  expect(localStorage.length).toBe(1);
  const json = localStorage.getItem(localStorage.key(0));
  expect(json).not.toMatch(/startAt|endAt|details|quality|private-visit|token/i);
  view.rerender(explorer('one', 'other'));
  expect(screen.queryByText('Review')).toBeNull();
  view.rerender(explorer('two', 'site'));
  expect(screen.queryByText('Review')).toBeNull();
  view.rerender(explorer());
  fill(/^Saved setups/, 'Review');
  expect(screen.getByLabelText('Event')).toHaveValue('update');
  expect(screen.getByLabelText(/^Access type/)).toHaveValue('manual');
  expect(screen.getByLabelText(/^Sample/)).toHaveValue('marked');
  expect(api.post).toHaveBeenCalledTimes(1);
});

test('rejects sensitive grouping and keeps stale, empty and failed queries distinct', async () => {
  render(explorer());
  click('Page view');
  click('+ Group by');
  fill('Group by 1', 'user_id');
  click('Run analysis');
  expect(screen.getByRole('alert')).toHaveTextContent('category');
  expect(api.post).not.toHaveBeenCalled();
  fill('Group by 1', '$path');
  let finish: (data: unknown) => void;
  api.post.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  click('Run analysis');
  fill('Event', 'update');
  await act(async () => finish({ total: { count: 0 }, quality: { rows: 0 } }));
  expect(screen.queryByText('No matching data')).toBeNull();
  reply([]);
  click('Run analysis');
  expect(await screen.findByText('No matching data')).toBeVisible();
  api.post.mockRejectedValueOnce({ status: 413, code: 'behavior-explorer-window-capacity' });
  click('Run analysis');
  expect(await screen.findByRole('alert')).toHaveTextContent('20,000');
  expect(screen.queryByText('No matching data')).toBeNull();
});
