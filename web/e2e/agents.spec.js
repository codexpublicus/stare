// The files stare.pub publishes for agents (#161), checked on the deployed
// site: the build emitted them, they're served as JSON, and the pages carry
// their JSON-LD.
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { formatMillions } from '../src/lib/collection-figures.js';
import { publicCollection } from '../src/lib/collection-public.js';
import { readCollection } from '../src/lib/collection-read.js';

const SCHEMAS = ['collection.v1.schema.json', 'reporters.v1.schema.json', 'index-report.v1.schema.json', 'reports-index.v1.schema.json'];

test('/reporters.json maps abbreviations to slugs, with volumes and URL templates', async ({ request }) => {
  const response = await request.get('/reporters.json');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json\b/);
  const map = await response.json();
  expect(map.$schema).toBe('https://stare.pub/schemas/reporters.v1.schema.json');
  expect(map.format).toBe(1);
  expect(map.abbreviations['A.2d']).toEqual(['a2d']);
  expect(map.abbreviations['A. 2d']).toEqual(['a2d']);
  expect(map.reporters.a2d.cap).toBe(true);
  // `volumes` is what the index build the map names held (reporters.v1's schema): every
  // source's volumes, CourtListener-only ones included, so since v2026.10.22 A.2d starts
  // at 1, ahead of CAP's first, 31. Checked against that build's own manifest.
  const { version, base } = map.generated_from.index_build;
  const build = await (await request.get(`https://idx.stare.pub/${base}manifest.json`)).json();
  expect(build.version).toBe(version);
  const held = build.reporters.a2d;
  expect(held).toContain('31');
  expect(map.reporters.a2d.volumes).toMatchObject({ count: held.length, first: held[0], last: held.at(-1) });
  // citare v0.7.2 folded P.R.R. into pr and Cai. R. into cai (citare#105); the old
  // slugs were marked replaced for site release v2026.10.22.2 (D78) and aren't now.
  // p-r-r stays listed while the index build holds a volume under it.
  expect(map.abbreviations['P.R.R.']).toEqual(['pr']);
  expect(map.reporters['p-r-r']?.replaced_by).toBeUndefined();
  expect(map.reporters['cai-r']?.replaced_by).toBeUndefined();
  expect(map.urls.index).toBe('https://idx.stare.pub/{base}{slug}/{volume}.idx.gz');
  expect(map.generated_from.index_build.version).toMatch(/^v\d{4}\.\d{2}\.\d{2}/);
  expect(map.generated_from.citare_data).toMatch(/^citare-data-[0-9a-f]{16}\.bin$/);
  expect(map.license.url).toBe('https://creativecommons.org/licenses/by-nc-nd/4.0/');
  expect(map.license.source).toBe('https://stare.pub');
  // One entry per source (D65, D67): reporters-db with its commit, licence and notice,
  // and citare's own supplement under the map's own licence.
  expect(map.sources.map((s) => s.name)).toEqual(['reporters-db', 'citare']);
  expect(map.sources[1].license).toEqual(map.license);
  expect(map.sources[0].commit).toBe(map.generated_from.reporters_db_commit);
  expect(map.sources[0].license.id).toBe('BSD-2-Clause');
  expect(map.sources[0].license.text).toContain('Copyright (c) 2014, Free Law Project');
});

test('the citare data bundle\'s sidecar is served as JSON next to it, with its licence and sources', async ({ request }) => {
  const { data } = await (await request.get('/wasm/stare_wasm_bg.json')).json();
  const url = data.url.replace(/\.bin\.gz$/, '.json');
  const response = await request.get(url);
  expect(response.status()).toBe(200);
  const headers = response.headers();
  expect(headers['content-type']).toMatch(/^application\/json\b/);
  expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
  const sidecar = await response.json();
  expect(`/data/citare/v1/${sidecar.file}`).toBe(data.url);
  expect(sidecar.sha256).toBe(data.sha256);
  expect(sidecar.license.url).toBe('https://creativecommons.org/licenses/by-nc-nd/4.0/');
  expect(sidecar.sources.map((s) => s.name)).toEqual(['reporters-db', 'courts-db', 'citare']);
  expect(sidecar.sources[2].license).toEqual(sidecar.license);
  expect(sidecar.sources[1].license.text).toContain('Copyright (c) 2020, Free Law Project');
});

test('/collection.json gives the figures the front page shows, to any origin', async ({ page, request }) => {
  const response = await request.get('/collection.json', { headers: { Origin: 'https://example.org' } });
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json\b/);
  expect(response.headers()['access-control-allow-origin']).toBe('*');
  const c = await response.json();
  expect(c.$schema).toBe('https://stare.pub/schemas/collection.v1.schema.json');
  // The index build it names has these figures (#378).
  expect(c).toEqual(publicCollection(await readCollection({ version: c.index_version })));
  await page.goto('/');
  const shown = page.locator('#collection-cases');
  await expect(shown).toHaveText(`${formatMillions(c.decisions)} decisions`);
  await expect(shown).toHaveAttribute('data-index-version', c.index_version);
});

test('/openapi.json is the OpenAPI document in the repo', async ({ request }) => {
  const response = await request.get('/openapi.json');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json\b/);
  const local = JSON.parse(readFileSync(new URL('../public/openapi.json', import.meta.url), 'utf8'));
  expect(await response.json()).toEqual(local);
});

test('the JSON Schemas are published at their $id', async ({ request }) => {
  for (const name of SCHEMAS) {
    const response = await request.get(`/schemas/${name}`);
    expect(response.status(), name).toBe(200);
    expect(response.headers()['content-type'], name).toMatch(/^application\/json\b/);
    const schema = await response.json();
    expect(schema.$id).toBe(`https://stare.pub/schemas/${name}`);
    expect(schema['x-license'].url, name).toBe('https://creativecommons.org/licenses/by-nc-nd/4.0/');
  }
});

async function jsonLd(page, path) {
  await page.goto(path);
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  return blocks.map((b) => JSON.parse(b));
}

test('/ has WebSite JSON-LD and /data has Dataset JSON-LD', async ({ page }) => {
  const [site] = await jsonLd(page, '/');
  expect(site['@type']).toBe('WebSite');
  expect(site.url).toBe('https://stare.pub/');
  const [data] = await jsonLd(page, '/data');
  expect(data['@type']).toBe('Dataset');
  const urls = data.distribution.map((d) => d.contentUrl);
  expect(urls).toContain('https://stare.pub/reporters.json');
  expect(urls).toContain('https://idx.stare.pub/manifest.json');
  expect(data.hasPart.map((p) => p.license).sort()).toEqual([
    'https://creativecommons.org/licenses/by-nc-nd/4.0/',
    'https://creativecommons.org/licenses/by-nc-nd/4.0/',
    'https://creativecommons.org/licenses/by-nc-nd/4.0/',
    'https://creativecommons.org/publicdomain/mark/1.0/',
    'https://creativecommons.org/publicdomain/zero/1.0/',
  ]);
  const cl = data.isBasedOn.find((x) => x.url.includes('courtlistener'));
  expect(cl.license).toBe('https://creativecommons.org/publicdomain/mark/1.0/');
});

test('/llms.txt links the agent files', async ({ request }) => {
  const text = await (await request.get('/llms.txt')).text();
  for (const url of ['https://stare.pub/collection.json', 'https://stare.pub/reporters.json', 'https://stare.pub/openapi.json']) {
    expect(text).toContain(url);
  }
  // The CourtListener records are live (index v2026.10.22); the example record it links resolves.
  // Case pages are still unpublished, and llms.txt says so; only the records' claim must go.
  expect(text).not.toMatch(/CourtListener records[^\n]*aren't published yet/);
  const record = text.match(/https:\/\/data\.stare\.pub\/cl\/c\/\d+\/[0-9a-f]{16}\.json\.gz/)[0];
  const response = await request.get(record);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/gzip');
});
