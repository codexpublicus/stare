// Addresses of pages whose label starts with a digit (`35708(u)`, `240673-u`, `168n`): real
// labels from the live index, each opening its own line, through the same steps as the
// reader (the hash, then the WASM's lookup) and the search snippets (the card's route).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { wasm } from './wasm-node.js';
import { isCaseHash } from '../src/lib/caseroute.js';
import { idxEntries } from '../public/js/idx.js';
import { numberedCases, pickNumbered } from '../public/js/pagecases.js';
import { addressPage, citedPage, pageKey } from '../public/js/pagekey.js';
import { inputFromCitations } from '../public/js/resolve.js';
import { caseHash, parseHash } from '../public/js/router.js';
import { parseRoute } from '../public/js/snippets.js';

const { volumes } = JSON.parse(readFileSync(new URL('../../crates/stare/tests/fixtures/digit-labels.json', import.meta.url), 'utf8'));
const lookup = (bytes, page) => JSON.parse(wasm.lookup_idx(bytes, String(page)));

describe('an address opens its page\'s line', () => {
  for (const v of volumes) {
    const text = new TextEncoder().encode(`${v.lines.join('\n')}\n`);
    for (const [page, label, n] of v.opens) {
      test(`#${v.slug}/${v.volume}/${page}`, async () => {
        const p = parseHash(`#${v.slug}/${v.volume}/${page}`);
        assert.ok(p, 'it is an address');
        assert.ok(isCaseHash(`#${v.slug}/${v.volume}/${page}`), 'and the head script knows it');
        const entries = await idxEntries(p.reporter, p.volume, p.page, { readIdx: async () => text, lookup });
        // What resolve.js opens: a CAP case by its number, else a CourtListener record by its place.
        const hit = pickNumbered(numberedCases(entries, v.volume), p.seq)?.entry ?? entries[p.seq > 0 && p.seq <= entries.length ? p.seq - 1 : 0];
        const want = v.lines.filter((l) => l.startsWith(`${label},`))[n - 1];
        assert.equal(`${hit.page},${hit.source},${hit.ref}`, want.split(',').slice(0, 3).join(','));
        // What the reader then writes in the address bar names the same page and case.
        const again = parseHash(caseHash(p.reporter, p.volume, p.page, n));
        assert.deepEqual([again.page, again.seq], [p.page, n]);
        const r = parseRoute(`${v.slug}/${v.volume}/${page}`);
        assert.deepEqual([r.page, r.seq], [p.page, p.seq]);
      });
    }
  }
});

test('a pin page, a place in the text and a page view still follow the label', () => {
  const p = parseHash('#misc3d/89/1209(a)-03@1210~c=2');
  assert.deepEqual([p.page, p.seq, p.pin, p.cite], ['1209(a)', 3, 1210, 2]);
});

test('addressPage is pageKey, plus the labels that start with a digit', () => {
  for (const s of ['647', '0647', 'xxix', ' Supp.  1 ', '', '37,448', '1a,b', '647-01&p=2', '#x', '9'.repeat(17), null, 647]) {
    assert.equal(addressPage(s), pageKey(s), String(s));
  }
  assert.equal(addressPage('240673-U'), '240673-u');
  assert.equal(addressPage(' 013  U '), '013 u');
});

test('a citation\'s page is read as before: 1023 of 1023-24, never a label', () => {
  for (const s of ['647a', '35708(u)', '168n']) assert.equal(pageKey(s), null, s);
  assert.equal(citedPage('1023-24'), 1023);
  assert.equal(inputFromCitations([{ slug: 'p2d', volume: '997', page: '1023-24' }]).page, 1023);
});
