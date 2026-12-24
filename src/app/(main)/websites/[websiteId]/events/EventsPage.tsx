'use client';
import { Column, Tab, TabList, TabPanel, Tabs } from '@formami/react-zen';
import { type Key, useState } from 'react';
import { SessionModal } from '@/app/(main)/websites/[websiteId]/sessions/SessionModal';
import { WebsiteControls } from '@/app/(main)/websites/[websiteId]/WebsiteControls';
import { Panel } from '@/components/common/Panel';
import { useMessages, useShare } from '@/components/hooks';
import { EventsChart } from '@/components/metrics/EventsChart';
import { MetricsTable } from '@/components/metrics/MetricsTable';
import { getItem, setItem } from '@/lib/storage';
import { useApp } from '@/store/app';
import { BehaviorExplorer } from './BehaviorExplorer';
import { EventProperties } from './EventProperties';
import { EventsDataTable } from './EventsDataTable';
import { EventsMetricsBar } from './EventsMetricsBar';

const KEY_NAME = 'formami.events.tab';

export function EventsPage({ websiteId }) {
  const [selected, setTab] = useState(getItem(KEY_NAME) || 'chart');
  const share = useShare();
  const userId = useApp(state => state.user?.id);
  const zh = useApp(state => state.locale.startsWith('zh'));
  const canExplore = !!userId && !share;
  const tab = !canExplore && selected === 'explorer' ? 'chart' : selected;
  const { t, labels } = useMessages();

  const handleSelect = (value: Key) => {
    setItem(KEY_NAME, value);
    setTab(value);
  };

  return (
    <Column gap="3">
      <WebsiteControls websiteId={websiteId} allowFilter={tab !== 'explorer'} />
      {tab !== 'explorer' && <EventsMetricsBar websiteId={websiteId} />}
      <Panel minWidth="0" width="100%" style={{ overflow: 'hidden' }}>
        <Tabs
          selectedKey={tab}
          onSelectionChange={key => handleSelect(key)}
          style={{ minWidth: 0, width: '100%' }}
        >
          <TabList style={{ overflowX: 'auto', whiteSpace: 'nowrap' }}>
            <Tab id="chart">{t(labels.chart)}</Tab>
            <Tab id="activity">{t(labels.activity)}</Tab>
            <Tab id="properties">{t(labels.properties)}</Tab>
            {canExplore && <Tab id="explorer">{zh ? '行为分析' : 'Behavior explorer'}</Tab>}
          </TabList>
          {canExplore && (
            <TabPanel id="explorer" style={{ minWidth: 0, width: '100%' }}>
              <BehaviorExplorer
                key={JSON.stringify([userId, websiteId])}
                websiteId={websiteId}
                userId={userId}
                zh={zh}
              />
            </TabPanel>
          )}
          <TabPanel id="activity" style={{ minWidth: 0, width: '100%' }}>
            <EventsDataTable websiteId={websiteId} />
          </TabPanel>
          <TabPanel id="chart" style={{ minWidth: 0, width: '100%' }}>
            <Column gap="6">
              <Column border="bottom" paddingBottom="6">
                <EventsChart websiteId={websiteId} limit={50} allowBarDrill={true} />
              </Column>
              <MetricsTable
                websiteId={websiteId}
                type="event"
                title={t(labels.event)}
                metric={t(labels.count)}
                limit={50}
              />
            </Column>
          </TabPanel>
          <TabPanel id="properties" style={{ minWidth: 0, width: '100%', overflow: 'hidden' }}>
            <EventProperties websiteId={websiteId} />
          </TabPanel>
        </Tabs>
      </Panel>
      <SessionModal websiteId={websiteId} />
    </Column>
  );
}
