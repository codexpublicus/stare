// An automated accessibility pass (axe-core, through @axe-core/playwright) over the pages the
// smoke suite loads, in both themes: the landing, a case in each of its three views, /search/
// with results, /about, /self-host, /data and /check with a result, and a case at phone width
// with its details bar and sheet. A moderate, serious or critical violation fails the test; minor ones,
// and the moderate ones a page is still allowed (ALLOWED), are listed in the output and attached
// to the report without failing it. #270 and a11y.spec.js cover what axe can't see: the
// keyboard, the focus and the live regions.
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';

import { TREE_PATH, TREE_VERSION, TREES, treeResponse } from '../tests/fixtures/searchtree.js';

const IDX = 'https://idx.stare.pub';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'Content-Range,Accept-Ranges,Content-Length,ETag',
};
const CASE = '/#a2d/142/148-01';
const TITLE = 'Renaire Corp. v. Vaughn';
const FAILING = new Set(['moderate', 'serious', 'critical']);
// Moderate rules a page may still break, by page name. Empty: every page, /about and /self-host
// included, now passes the moderate rules.
const ALLOWED = {};

// The search page answered from the format-2 fixture tree (search.spec.js serves it the same
// way), so /search/ has results without a tree on R2.
async function serveSearchTree(page) {
  await page.route(`${IDX}/manifest.json`, (route) => route.fulfill({
    headers: { ...CORS, 'cache-control': 'no-cache' },
    contentType: 'application/json',
    body: JSON.stringify({ format: 2, version: TREE_VERSION, base: `v/${TREE_VERSION}/`, idx: 1, reporters: {} }),
  }));
  await page.route(`${IDX}/${TREE_PATH}/**`, (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, HEAD', 'access-control-allow-headers': 'range' } });
    }
    const r = treeResponse(new URL(req.url()).pathname.slice(1), req.headers().range, TREES[2].root);
    return route.fulfill({ status: r.status, headers: { ...CORS, ...r.headers }, body: r.body });
  });
}

async function openCase(page) {
  await page.goto(CASE);
  await expect(page.locator('#topbar-case')).toHaveText(TITLE);
  await expect(page.locator('#reader a.cite-link').first()).toBeVisible();
}

// Each page, and how to get it to the state worth checking.
const PAGES = {
  landing: async (page) => {
    await page.goto('/');
    await expect(page.locator('#landing-input')).toBeVisible();
  },
  'case, Reader': openCase,
  'case, Archival PDF': async (page) => {
    await openCase(page);
    await page.click('#tab-pdf');
    await expect(page.locator('#pdf-viewer .pdf-page').first()).toHaveAttribute('data-rendered', /\d+/, { timeout: 30_000 });
  },
  'case, Raw Scans': async (page) => {
    await openCase(page);
    await page.click('#tab-pages');
    await expect(page.locator('#page-viewer .page-wrapper').first()).toHaveAttribute('data-rendered', /\d+/, { timeout: 30_000 });
  },
  'search with results': async (page) => {
    await serveSearchTree(page);
    await page.goto('/search/?q=contract');
    await expect(page.locator('#search-results > li')).toHaveCount(20);
  },
  about: async (page) => {
    await page.goto('/about');
    await expect(page.locator('h1').first()).toBeVisible();
  },
  'self-host': async (page) => {
    await page.goto('/self-host/');
    await expect(page.locator('h1').first()).toBeVisible();
  },
  data: async (page) => {
    await page.goto('/data');
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
  },
  'check with a result': async (page) => {
    await page.goto('/check');
    await page.fill('#check-input', 'See Barney v. Oelrichs, 138 U.S. 529 (1891).');
    await page.click('#check-btn');
    await expect(page.locator('#check-summary')).toHaveText('1 cited case found (1 resolvable)');
  },
};

// One violation as a line per element: rule, impact, help, and the element's selector.
const describe = (v) => v.nodes.map((n) => `  [${v.impact}] ${v.id}: ${v.help}\n    ${n.target.join(' ')}\n    ${n.failureSummary?.replace(/\n/g, '\n    ') ?? ''}`).join('\n');

// Fails on a moderate, serious or critical violation the page isn't allowed; lists and
// attaches the rest.
async function check(page, testInfo, what, name) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const allowed = (v) => v.impact === 'moderate' && ALLOWED[name]?.has(v.id);
  const failing = violations.filter((v) => FAILING.has(v.impact) && !allowed(v));
  const reported = violations.filter((v) => !failing.includes(v));
  if (reported.length) {
    const text = reported.map(describe).join('\n');
    console.log(`axe, minor and allowed, ${what}:\n${text}`);
    await testInfo.attach('axe-minor-allowed.txt', { body: text, contentType: 'text/plain' });
  }
  expect(failing.map(describe).join('\n'), 'moderate, serious or critical axe violations').toBe('');
}

for (const theme of ['light', 'dark']) {
  for (const [name, open] of Object.entries(PAGES)) {
    test(`axe: ${name} (${theme})`, async ({ page }, testInfo) => {
      test.slow(name.startsWith('case, ') && name !== 'case, Reader');
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await open(page);
      await check(page, testInfo, `${name} (${theme})`, name);
    });
  }
}

// The case at phone width (D214): the case details bar, and the sheet it opens.
const PHONE_PAGES = {
  'case at phone width, bar': openCase,
  'case at phone width, menu open': async (page) => {
    await openCase(page);
    await page.click('#site-menu summary');
    await expect(page.getByRole('navigation', { name: 'Site' })).toBeVisible();
  },
  'case at phone width, sheet open': async (page) => {
    await openCase(page);
    await page.click('#sheet-bar');
    await expect(page.locator('#case-sheet')).toHaveAttribute('role', 'dialog');
    await expect(page.locator('#copy-link-btn')).toBeVisible();
  },
};

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const theme of ['light', 'dark']) {
    for (const [name, open] of Object.entries(PHONE_PAGES)) {
      test(`axe: ${name} (${theme})`, async ({ page }, testInfo) => {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await open(page);
        await check(page, testInfo, `${name} (${theme})`, name);
      });
    }
  }
});
