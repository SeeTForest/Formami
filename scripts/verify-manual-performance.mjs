// Local only. Load compiled web SDK and tracker, intercept all browser traffic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const origin = 'http://127.0.0.1:3035';
const dist = resolve(process.argv[2] || '../formami-sdk/typescript/dist');
const script = readFileSync('public/script.js');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const scenario of ['normal', 'synthetic', 'dnt', 'withdrawn', 'off', 'legacy']) {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const requests = [];
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Local fixture</title><h1>Manual page</h1>',
        });
      if (url.pathname === '/script.js')
        return route.fulfill({ contentType: 'application/javascript', body: script });
      if (/^\/(?:web|core)\/[a-z-]+\.js$/.test(url.pathname))
        return route.fulfill({
          contentType: 'application/javascript',
          body: readFileSync(resolve(dist, url.pathname.slice(1))),
        });
      if (url.pathname === '/api/send') {
        requests.push(request.postDataJSON());
        return route.fulfill({ json: {} });
      }
      return route.abort();
    });
    await page.goto(`${origin}/?q=private#secret`);
    await page.evaluate(async scenario => {
      if (scenario === 'dnt') Object.defineProperty(navigator, 'doNotTrack', { value: '1' });
      const { createWebAnalytics } = await import('/web/index.js');
      const sdk = createWebAnalytics({
        endpoint: location.origin,
        allowInsecureLocalhost: true,
        hostname: location.hostname,
        product: 'fixture',
        environment: 'staging',
        surface: 'test',
        websiteId: crypto.randomUUID(),
        initialConsent: 'granted',
        performance: scenario !== 'off',
        autoTrack: false,
      });
      window.fixture = sdk;
      const synthetic = scenario === 'synthetic';
      const meta =
        scenario === 'legacy'
          ? {}
          : {
              page_id: crypto.randomUUID(),
              synthetic,
              ...(synthetic ? { run_id: crypto.randomUUID() } : {}),
            };
      window.meta = meta;
      if (
        !sdk.page({
          path: '/one?raw=private#secret',
          referrer: 'https://example.org/p?q=private',
          ...meta,
        }).accepted
      )
        throw Error('manual PV rejected');
    }, scenario);
    await page.waitForFunction(() => !!window.formami);
    await page.evaluate(async () => {
      await window.fixture.flush();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.evaluate(async scenario => {
      const sdk = window.fixture;
      if (scenario === 'withdrawn') sdk.setConsent('withdrawn');
      history.pushState({}, '', '/changed?q=private');
      if (scenario === 'normal') {
        sdk.page({
          path: '/two',
          page_id: crypto.randomUUID(),
          synthetic: false,
          referrer: '/one',
        });
        await sdk.flush();
      }
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(new Event('pagehide'));
    }, scenario);
    await page.waitForLoadState('networkidle');
    const perf = requests.filter(r => r.type === 'performance').map(r => r.payload);
    assert.equal(
      requests.filter(r => r.type === 'event').length,
      scenario === 'normal' ? 2 : scenario === 'dnt' ? 0 : 1,
      scenario,
    );
    assert.deepEqual(
      perf.map(p => p.url),
      scenario === 'normal' ? ['/one', '/two'] : scenario === 'legacy' ? ['/one'] : [],
      scenario,
    );
    assert(!/private|secret/.test(JSON.stringify(requests)));
    if (perf.length) {
      assert.equal(perf[0].cls, 0);
      assert.equal(typeof perf[0].ttfb, 'number');
      assert.equal(perf[0].referrer, 'https://example.org');
      assert(!perf.some(p => p.data));
      if (perf.length > 1) assert.equal(perf[1].ttfb, undefined);
    }
    console.log('PASS', scenario);
    await page.close();
  }
} finally {
  await browser.close();
}
