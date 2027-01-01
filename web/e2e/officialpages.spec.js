// Cases CAP's scan puts on another page than the official one (#377). 3 N.J.L. is a reprint:
// Green v. Lawrence, 3 N.J.L. 850, is CAP's `0416-01`, and the case officially at 416,
// Heirs of Potter v. Potter's Widow, is its `0009-02`. A permanent address names the file, so
// it opens that file, at its official page. The volume's index lines (build v2026.11.05.3) and
// the cases' ledger rows (v2026.11.08) are served from web/tests/fixtures/official-pages/; the
// case text comes from the live zip, as in the other specs.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { test as base, expect } from '@playwright/test';
import { newTab } from './newtab.js';

const DATA = new URL('../tests/fixtures/official-pages/', import.meta.url);
const cors = { 'Access-Control-Allow-Origin': '*' };
const gz = (body) => ({ status: 200, headers: cors, contentType: 'application/gzip', body: gzipSync(body) });
const GREEN = { key: 'us/nj/rpt.3-njl-850/1811-09-00', id: '03jz7qk', title: 'Green v. Lawrence', cite: '3 N.J.L. 850', hash: '#njl/3/850-01' };
const POTTER = { key: 'us/nj/rpt.3-njl-416/1808-05-00', title: "Heirs of Potter v. Potter's Widow", cite: '3 N.J.L. 416', hash: '#njl/3/416-02' };
const NOTE = "CAP's scan numbers the case on another page";

// Each page's console errors and warnings, which fail its test unless it expects them.
const allProblems = new WeakMap();
const problemsOf = (page) => allProblems.get(page);

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    allProblems.set(page, problems);
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') problems.push(`console.${msg.type()}: ${msg.text()}`);
    });
    page.on('pageerror', (err) => problems.push(`uncaught: ${err.message}`));
    await page.route('https://data.stare.pub/crk/ledger/**', (route) => {
      const path = new URL(route.request().url()).pathname.replace('/crk/ledger/', '');
      if (path === 'latest.json') {
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: readFileSync(new URL('latest.json', DATA)) });
      }
      return route.fulfill(gz(readFileSync(new URL(`${path.match(/^s\/([0-9a-f]{16})\.json\.gz$/)[1]}.json`, DATA))));
    });
    await page.route((url) => url.hostname === 'idx.stare.pub' && url.pathname.endsWith('/njl/3.idx.gz'),
      (route) => route.fulfill(gz(readFileSync(new URL('njl-3.idx', DATA)))));
    await page.route(/^https:\/\/idx\.stare\.pub\/(v\/[^/]+\/)?d\/[0-9a-z]\.json\.gz$/, (route) => route.fulfill(gz(JSON.stringify({
      format: 'stare-decision-routes-shard', format_version: 1, shard: GREEN.id[5], records: {},
      cap: { [GREEN.id]: { key: GREEN.key, sources: ['cap:njl/3/0416-01'], clusters: [8094826] } },
    }))));
    await use(page);
    expect(problems, 'console errors or warnings').toEqual([]);
  },
});

const at = (page) => { const u = new URL(page.url()); return u.pathname + u.hash; };
async function shows(page, c) {
  await expect(page.locator('#reader .reader-title')).toHaveText(c.title);
  await expect(page.locator('#topbar-cite')).toHaveText(c.cite);
}

test('a key opens the case its row names, though another is officially at the scan page', async ({ page }) => {
  await page.goto(`/k/${GREEN.key}/`);
  await shows(page, GREEN);
  expect(at(page)).toBe(`/k/${GREEN.key}/`);
  await expect(page.locator('#reader .reader-alias')).toContainText(NOTE);
});

test('the case officially at that page opens from its own key', async ({ page }) => {
  await page.goto(`/k/${POTTER.key}/`);
  await shows(page, POTTER);
  expect(at(page)).toBe(`/k/${POTTER.key}/`);
});

test('a decision id opens the case its route names', async ({ page }) => {
  await page.goto(`/d/${GREEN.id}/`);
  await shows(page, GREEN);
  expect(at(page)).toBe(`/d/${GREEN.id}/`);
});

test('the case hash is the official page, and opens the same case again', async ({ page }) => {
  for (const c of [GREEN, POTTER]) {
    await page.goto(`/${c.hash}`);
    await shows(page, c);
    expect(at(page)).toBe(`/${c.hash}`);
    await page.reload();
    await shows(page, c);
  }
});

test('each of the cases officially on one page opens from its own key', async ({ page }) => {
  const titles = new Set();
  for (const [n, seq] of [['', 2], ['~2', 1], ['~3', 3]]) {
    await page.goto(`/k/us/nj/rpt.3-njl-456/1808-11-00${n}/`);
    const file = { 1: '0050-01', 2: '0048-02', 3: '0051-01' }[seq];
    await expect(page.locator('#reader .multi-notice strong')).toHaveText(file);
    await expect(page.locator('#reader .multi-notice')).toContainText('3 cases start on this page');
    const title = await page.locator('#reader .reader-title').textContent();
    titles.add(title);
    // The same case by its hash.
    await page.goto('about:blank');
    await page.goto(`/#njl/3/456-0${seq}`);
    await expect(page.locator('#reader .multi-notice strong')).toHaveText(file);
    await expect(page.locator('#reader .reader-title')).toHaveText(title);
  }
  expect(titles.size).toBe(3);
});

test('a switch between the cases on an official page names the one shown', async ({ page }) => {
  await page.goto('/#njl/3/456-02');
  await expect(page.locator('#reader .multi-notice strong')).toHaveText('0048-02');
  await page.locator('#reader .multi-link', { hasText: '0051-01' }).click();
  await expect(page.locator('#reader .multi-notice strong')).toHaveText('0051-01');
  expect(at(page)).toBe('/#njl/3/456-03');
});

test('a switch works as soon as its link is on the page', async ({ page }) => {
  // Clicked in the task that adds it, while the case shown is still being drawn.
  await page.addInitScript(() => {
    new MutationObserver((_, seen) => {
      const link = document.querySelector('#reader .multi-link[data-case="0051-01"]');
      if (!link) return;
      seen.disconnect();
      link.click();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/#njl/3/456-02');
  await expect(page.locator('#reader .multi-notice strong')).toHaveText('0051-01');
  expect(at(page)).toBe('/#njl/3/456-03');
});

// The index file with one of its lines changed.
const serveIndex = (page, change) => page.route(
  (url) => url.hostname === 'idx.stare.pub' && url.pathname.endsWith('/njl/3.idx.gz'),
  (route) => route.fulfill(gz(change(readFileSync(new URL('njl-3.idx', DATA), 'utf8')))),
);

test("the note about the scan's page is the case's shown, after a switch too", async ({ page }) => {
  // 0048-02 as if the scan had it on page 456 too, with no official line.
  await serveIndex(page, (text) => text.replace('456,cap,njl/3/0048-02,via=official:njl,', '456,cap,0048-02,'));
  await page.goto('/#njl/3/456-01');
  const shown = page.locator('#reader .multi-notice strong');
  const note = page.locator('#reader .reader-alias');
  await expect(shown).toHaveText('0050-01');
  await expect(note).toContainText(NOTE);
  await page.locator('#reader .multi-link', { hasText: '0048-02' }).click();
  await expect(shown).toHaveText('0048-02');
  await expect(note).toHaveCount(0);
  await page.locator('#reader .multi-link', { hasText: '0051-01' }).click();
  await expect(shown).toHaveText('0051-01');
  await expect(note).toContainText('Cited as njl 3 456.');
});

test("another of the page's cases opens in a new tab", async ({ page, context }) => {
  await page.goto('/k/us/nj/rpt.3-njl-456/1808-11-00/');
  const link = page.locator('#reader .multi-link', { hasText: '0051-01' });
  for (const how of [{ modifiers: ['ControlOrMeta'] }, { button: 'middle' }]) {
    const tab = await newTab(context, () => link.click(how));
    await expect(tab).toHaveURL(/\/#njl\/3\/456-03$/);
    expect(new URL(tab.url()).pathname).toBe('/');
    await tab.close();
  }
  await expect(page.locator('#reader .multi-notice strong')).toHaveText('0048-02');
});

test('only the case the address numbers is read, from the first request', async ({ page }) => {
  const ranges = [];
  page.on('request', (r) => { if (r.url().endsWith('/njl/3.zip')) ranges.push(r.headers().range); });
  await page.goto('/#njl/3/456-03');
  await expect(page.locator('#reader .multi-notice strong')).toHaveText('0051-01');
  // The spans of the page's cases, from the index's lines: 0051-01's, not 0048-02's or 0050-01's.
  expect(ranges[0]).toBe('bytes=63392-64122');
  expect(ranges.filter((r) => /^bytes=(60027|61990)-/.test(r || ''))).toEqual([]);
});

test('the arrows step through the volume, each case at its official page', async ({ page }) => {
  await page.goto(`/k/${GREEN.key}/`);
  await shows(page, GREEN);
  await page.locator('#next-btn').click();
  await expect(page.locator('#topbar-cite')).toHaveText('3 N.J.L. 851');
  expect(at(page)).toBe('/#njl/3/851-01');
  await page.locator('#prev-btn').click();
  await shows(page, GREEN);
  expect(at(page)).toBe(`/${GREEN.hash}`);
  await page.locator('#prev-btn').click();
  await expect(page.locator('#topbar-cite')).toHaveText('3 N.J.L. 848');
});

for (const [name, path] of [['key', `/k/${GREEN.key}/`], ['decision id', `/d/${GREEN.id}/`]]) {
  test(`a place in the case stays with its ${name}'s address`, async ({ page }) => {
    await page.goto(`${path}${GREEN.hash}~v=pdf&p=2`);
    await expect(page.locator('#tab-pdf')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#topbar-cite')).toHaveText(GREEN.cite);
    expect(at(page)).toBe(`${path}${GREEN.hash}~v=pdf&p=2`);
  });
}

test("a key whose file the index doesn't list says so, and shows no case", async ({ page }) => {
  await serveIndex(page, (text) => text.split('\n').filter((l) => !l.includes('0416-01')).join('\n'));
  await page.goto(`/k/${GREEN.key}/`);
  await expect(page.locator('#landing-status')).toContainText("stare.pub's index doesn't list the case this link names");
  await expect(page.locator('#resolved')).toBeHidden();
});

// A split volume: part 0 lists Green v. Lawrence, and a later part that fails is another case's.
test('a case opens when a later part of its index fails', async ({ page }) => {
  await page.route((url) => url.hostname === 'idx.stare.pub' && url.pathname.endsWith('/njl/3.1.idx.gz'),
    (route) => route.fulfill({ status: 404, headers: cors, body: '' }));
  await serveIndex(page, (text) => `#parts,1000\n${text}`);
  await page.goto(`/k/${GREEN.key}/`);
  await shows(page, GREEN);
  await expect.poll(() => problemsOf(page).length).toBeGreaterThan(0);
  expect(problemsOf(page).splice(0).every((p) => /404/.test(p))).toBe(true);
});
