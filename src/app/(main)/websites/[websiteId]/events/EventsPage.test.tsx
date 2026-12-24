import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { EventsPage } from './EventsPage';

const context = vi.hoisted(() => ({ user: { id: 'first' }, share: false, locale: 'en-US' }));
vi.mock('@/store/app', () => ({ useApp: selector => selector(context) }));
vi.mock('@/components/hooks', () => ({
  useShare: () => context.share,
  useMessages: () => ({
    t: label => label,
    labels: { chart: 'Chart', activity: 'Activity', properties: 'Properties' },
  }),
  useApi: () => ({ useQuery: () => ({ data: [] }) }),
  useDateParameters: () => ({ startAt: 1, endAt: 99 }),
}));
vi.mock('@/components/common/Panel', () => ({ Panel: ({ children }) => <div>{children}</div> }));
vi.mock('../WebsiteControls', () => ({
  WebsiteControls: ({ allowFilter }) => <div>Date range {allowFilter && 'Global filter'}</div>,
}));
vi.mock('../sessions/SessionModal', () => ({ SessionModal: () => null }));
vi.mock('./EventsMetricsBar', () => ({ EventsMetricsBar: () => <div>Overview metrics</div> }));
vi.mock('./EventsDataTable', () => ({ EventsDataTable: () => null }));
vi.mock('./EventProperties', () => ({ EventProperties: () => null }));
vi.mock('@/components/metrics/EventsChart', () => ({ EventsChart: () => null }));
vi.mock('@/components/metrics/MetricsTable', () => ({ MetricsTable: () => null }));

test('the explorer uses only date controls, resets on identity changes, and stays out of shared pages', async () => {
  localStorage.clear();
  const view = render(<EventsPage websiteId="one" />);
  expect(screen.getByText(/Global filter/)).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Behavior explorer' }));
  const event = await screen.findByLabelText('Event');
  expect(screen.getByText('Date range')).toBeVisible();
  expect(screen.queryByText(/Global filter/)).toBeNull();
  expect(screen.queryByText('Overview metrics')).toBeNull();
  fireEvent.change(event, { target: { value: 'first' } });
  view.rerender(<EventsPage websiteId="two" />);
  expect(screen.getByLabelText('Event')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Event'), { target: { value: 'second' } });
  context.user.id = 'second';
  context.locale = 'zh-CN';
  view.rerender(<EventsPage websiteId="two" />);
  expect(screen.getByLabelText('事件')).toHaveValue('');
  context.share = true;
  view.rerender(<EventsPage websiteId="two" />);
  expect(screen.queryByRole('tab', { name: '行为分析' })).toBeNull();
  expect(screen.getByText('Overview metrics')).toBeVisible();
  localStorage.clear();
});
