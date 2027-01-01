// The tab `open` (a click, or Enter, on a link) opens in `context`. Headless Chromium drops a
// middle-click now and then, on a page with nothing but a link too, so a click that opens
// nothing is made again.
export async function newTab(context, open) {
  for (let attempt = 1; ; attempt += 1) {
    const [tab] = await Promise.all([
      context.waitForEvent('page', { timeout: 4000 }).catch((e) => {
        if (attempt === 3) throw e;
        return null;
      }),
      open(),
    ]);
    if (tab) return tab;
  }
}
