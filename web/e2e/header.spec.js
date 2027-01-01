// The header every page has (#379), its menu where a case's top bar has no room for the
// links, the front page's panel, and /about's anchors.
import { test, expect } from '@playwright/test';

const LINKS = [['Check', '/check'], ['Search', '/search/'], ['Run a copy', '/self-host/'], ['About', '/about']];
const PAGES = [['/', null], ['/check', 'Check'], ['/search/', 'Search'], ['/self-host/', 'Run a copy'], ['/about', 'About'], ['/data', null], ['/updates', null]];
const CASE = '/#a2d/142/148-01';
const TITLE = 'Renaire Corp. v. Vaughn';
const LONG = '/#ill-app-3d/138/1012-01';

const nav = (page) => page.getByRole('navigation', { name: 'Site' });
const toggle = (page) => page.getByRole('button', { name: 'Toggle dark mode' });
const theme = (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));

async function expectLinks(page, here = null) {
  await expect(nav(page)).toHaveCount(1);
  const links = nav(page).getByRole('link');
  await expect(links).toHaveText(LINKS.map(([text]) => text));
  for (const [i, [text, href]] of LINKS.entries()) {
    await expect(links.nth(i)).toBeVisible();
    await expect(links.nth(i)).toHaveAttribute('href', href);
    if (text === here) await expect(links.nth(i)).toHaveAttribute('aria-current', 'page');
    else await expect(links.nth(i)).not.toHaveAttribute('aria-current', /.*/);
  }
}

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function openCase(page, path = CASE) {
  await page.goto(path);
  await expect(page.locator('#reader-title')).toBeVisible();
}

for (const [path, here] of PAGES) {
  test(`${path} has the site's links and the theme button, at every width`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(path);
    for (const width of [1280, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expectLinks(page, here);
      await expect(toggle(page)).toBeVisible();
      expect(await overflow(page), `${width} px`).toBeLessThanOrEqual(0);
    }
    await toggle(page).click();
    expect(await theme(page)).toBe('dark');
    await page.reload();
    expect(await theme(page)).toBe('dark');
    await toggle(page).click();
    expect(await theme(page)).toBe(null);
  });
}

for (const path of ['/about', '/check', '/search/', '/data', '/updates', '/self-host/']) {
  test(`${path}'s skip link passes the header`, async ({ page }) => {
    await page.goto(path);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to the content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });
}

test('the front page\'s skip link goes to the search box', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('#landing-input')).toBeFocused();
  await expect(page.locator('#landing')).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  for (const [path, here] of PAGES) {
    test(`${path} keeps the links, and has no dead theme button`, async ({ page }) => {
      await page.goto(path);
      await expectLinks(page, here);
      await expect(page.locator('[data-theme-toggle]').first()).toBeHidden();
    });
  }
  test('/about opens its technical notes', async ({ page }) => {
    await page.goto('/about');
    const notes = page.getByText('When you look up a citation, your browser:');
    await expect(notes).toBeHidden();
    await page.getByText('What your browser downloads').click();
    await expect(notes).toBeVisible();
  });
});

test('a case\'s top bar has the links in a row at 1280 px, and no menu', async ({ page }) => {
  await openCase(page);
  await expectLinks(page);
  await expect(page.locator('#site-menu')).toBeHidden();
  await expect(toggle(page)).toBeVisible();
});

for (const width of [1000, 768, 390, 360]) {
  test(`a case's top bar has the menu at ${width} px, on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openCase(page, LONG);
    await expect(page.locator('#topbar-cite')).toHaveText('138 Ill. App. 3d 1012');
    const bar = page.locator('#topbar');
    expect((await bar.boundingBox()).height).toBe(40);
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(nav(page)).toHaveCount(0);

    await page.locator('#site-menu summary').click();
    await expectLinks(page);
    const menu = await nav(page).boundingBox();
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(width);
    await nav(page).getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about\/?$/);
  });
}

test.describe('the menu on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('by keyboard: Enter opens it, Tab walks the links and leaves, Escape closes it', async ({ page }) => {
    await openCase(page);
    const summary = page.locator('#site-menu summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    for (const [name] of LINKS) {
      await page.keyboard.press('Tab');
      await expect(nav(page).getByRole('link', { name })).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(nav(page)).toHaveCount(0);
    await expect(summary).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(nav(page)).toHaveCount(1);
    for (let i = 0; i <= LINKS.length; i++) await page.keyboard.press('Tab');
    await expect(nav(page)).toHaveCount(0);
  });

  test('a tap elsewhere closes it', async ({ page }) => {
    await openCase(page);
    await page.locator('#site-menu summary').click();
    await expect(nav(page)).toHaveCount(1);
    await page.locator('#reader').click({ position: { x: 20, y: 400 } });
    await expect(nav(page)).toHaveCount(0);
  });

  test('it makes way for the citation editor', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openCase(page);
    await page.click('#topbar-cite');
    await expect(page.locator('#site-menu')).toBeHidden();
    expect((await page.locator('#topbar-cite-input').boundingBox()).width).toBeGreaterThan(60);
    await page.keyboard.press('Escape');
    await expect(page.locator('#site-menu')).toBeVisible();
  });
});

test('the front page: the Try links, the tools, then the panel, in sight on a desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.landing-example')).toHaveText(['248 N.Y. 339', '5 U.S. 137', '31 A.2d 647']);
  await expect(page.locator('.landing-tool')).toHaveCount(3);
  const panel = page.getByRole('region', { name: 'Run your own copy' });
  await expect(panel.getByRole('link', { name: 'Get the file' })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('link', { name: 'Get the file' })).toHaveAttribute('href', '/self-host/');
  await expect(panel.getByRole('listitem')).toHaveCount(4);
});

for (const [cite, title] of [['248 N.Y. 339', /Palsgraf v\. Long Island/], ['5 U.S. 137', /Marbury v\. Madison/]]) {
  test(`the Try link ${cite} opens its case`, async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: cite }).click();
    await expect(page.locator('#reader-title')).toHaveText(title);
  });
}

test('/about keeps the #whats-new anchor, on the latest release\'s line', async ({ page }) => {
  await page.goto('/about#whats-new');
  const line = page.locator('#whats-new');
  await expect(line).toBeInViewport();
  const link = line.getByRole('link').first();
  const tag = await link.textContent();
  expect(tag).toMatch(/^v\d{4}\.\d{2}\.\d{2}\.\d+$/);
  await link.click();
  await expect(page.locator(`[id="${tag}"]`)).toBeInViewport();
});

for (const [colorScheme, shown, hidden] of [['light', 'in-light', 'in-dark'], ['dark', 'in-dark', 'in-light']]) {
  test(`/about fetches only the ${colorScheme} picture of the reader`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/about');
    const loaded = (cls) => page.locator(`img.${cls}`).evaluate((i) => i.complete && i.naturalWidth > 0);
    await expect.poll(() => loaded(shown)).toBe(true);
    expect(await loaded(hidden)).toBe(false);
  });
}

// Layout shifts from the first paint, at phone and laptop sizes.
for (const width of [390, 1280]) {
  for (const path of ['/', '/about', '/self-host/']) {
    test(`${path} loads without shifting at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript(() => {
        window.shift = 0;
        new PerformanceObserver((list) => { for (const e of list.getEntries()) window.shift += e.value; }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto(path, { waitUntil: 'networkidle' });
      expect(await page.evaluate(() => window.shift)).toBeLessThan(0.02);
    });
  }
}
