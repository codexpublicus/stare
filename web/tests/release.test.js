// The newest release's figures (#378, #379): how the build reads them (release-read.js), how
// the pages word them (release.js), and that no page has a size of its own.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

import { LARGER_TIERS, copySize, formatBytes, release } from '../src/lib/release.js';
import { readRelease, releaseFigures } from '../src/lib/release-read.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const RELEASE = {
  format: 'stare-mirror-release', format_version: '1.1.0', release: 'v2027.01.05', created: '2027-01-05T00:00:00Z', data_date: '2027-01-02',
  tiers: { 1: { components: ['site'], tar: { bytes: 512_000_000 } } },
};
const ROOT = 'https://data.test/releases';

// A releases directory: latest.json pinning `body` as its release.json.
function server(body, pin = {}) {
  const json = JSON.stringify(body);
  const latest = { release: body.release, release_json: { sha256: createHash('sha256').update(json).digest('hex') }, ...pin };
  const files = { [`${ROOT}/latest.json`]: JSON.stringify(latest), [`${ROOT}/${body.release}/release.json`]: json };
  return async (url) => (url in files ? new Response(files[url]) : new Response('', { status: 404 }));
}

describe('reading the newest release', () => {
  test('follows latest.json to release.json and takes the tar\'s size', async () => {
    assert.deepEqual(await readRelease({ releases: ROOT, fetch: server(RELEASE) }), {
      release: 'v2027.01.05', date: '2027-01-05', data_date: '2027-01-02', tiers: [1], tier1_bytes: 512_000_000,
    });
  });

  test('fails when a file is missing, isn\'t the one pinned, or has no size', async () => {
    await assert.rejects(readRelease({ releases: ROOT, fetch: async () => new Response('', { status: 404 }) }), /HTTP 404 for .*latest\.json/);
    await assert.rejects(readRelease({ releases: ROOT, fetch: async () => { throw new Error('offline'); } }), /couldn't fetch .*latest\.json: offline/);
    await assert.rejects(readRelease({ releases: ROOT, fetch: server(RELEASE, { release: 'v2027.01.06' }) }), /HTTP 404 for .*v2027\.01\.06/);
    await assert.rejects(readRelease({ releases: ROOT, fetch: server(RELEASE, { release_json: { sha256: '00' } }) }), /isn't the file latest\.json pins/);
    await assert.rejects(readRelease({ releases: ROOT, fetch: server({ ...RELEASE, tiers: { 1: {} } }) }), /tiers\.1\.tar\.bytes/);
    assert.throws(() => releaseFigures({ ...RELEASE, format_version: '2.0.0' }), /not stare-mirror-release 1\.x/);
    assert.throws(() => releaseFigures({ ...RELEASE, tiers: { 2: {} } }), /no tier 1/);
  });
});

describe('what the pages say', () => {
  test('sizes are decimal: MB, then GB from a thousand', () => {
    assert.equal(formatBytes(468_326_400), '468 MB');
    assert.equal(formatBytes(999_499_999), '999 MB');
    assert.equal(formatBytes(999_500_000), '1 GB');
    assert.equal(formatBytes(1_230_000_000), '1.2 GB');
    assert.throws(() => formatBytes(undefined), RangeError);
    assert.equal(copySize, formatBytes(release.tier1_bytes));
  });

  test('a larger tier is "Not yet" until the release has it', () => {
    for (const t of LARGER_TIERS) assert.equal(t.published, release.tiers.includes(t.tier));
  });

  test('the larger tiers\' disks are the ones the kit README plans for', () => {
    const readme = read('../mirror-kit/README.md').replace(/\s+/g, ' ');
    for (const words of ['a 128 GB SSD holds tier 2', 'a 2 TB SSD holds tier 3', 'tier 4 (about 12 TB)']) assert.ok(readme.includes(words), words);
    assert.deepEqual(LARGER_TIERS.map((t) => t.disk), ['128 GB SSD', '2 TB SSD', 'about 12 TB']);
  });

  test('no page or component types a download or collection size', () => {
    // The one typed size left is /about's 84 MB and 200 MB, measured files in its
    // technical notes, inside <details>.
    for (const dir of ['src/pages', 'src/components']) {
      for (const name of readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((n) => n.endsWith('.astro'))) {
        const text = read(`${dir}/${name}`).replace(/<details[\s\S]*?<\/details>/g, '').replace(/^\s*(?:\/\/|<!--).*$/gm, '');
        assert.deepEqual(text.match(/\b\d[\d.,]*\s?(?:MB|GB|TB)\b/g) ?? [], [], `${dir}/${name}`);
      }
    }
  });
});
