// A split volume's `#parts` header, read in JS (#382). A part can start at a label that
// begins with a digit (`31200(u)`, a New York slip opinion), which no citation is read as:
// the header has to be kept all the same, or every later part is skipped without an error.
// The vectors are the Rust reader's too (crates/stare/src/idx.rs).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  idxEntriesJs, idxZipHint, parseIdxText, partFor, readVolume, volumeCaseFiles, volumeEntries,
} from '../public/js/idx.js';
import { casePlaces } from '../public/js/pagecases.js';

const VECTORS = JSON.parse(readFileSync(new URL('../../crates/stare/tests/fixtures/idx-parts.json', import.meta.url), 'utf8'));

describe('the #parts header', () => {
  for (const v of VECTORS.headers) {
    test(v.name, () => {
      const { parts } = parseIdxText(`${v.header}\n1,cap,0001-01\n`);
      assert.deepEqual(parts, v.parts);
      for (const [page, part] of v.pages) assert.equal(partFor(parts, page), part, String(page));
    });
  }

  for (const header of VECTORS.malformed) {
    test(`${JSON.stringify(header)} is an error, not a volume of one part`, () => {
      assert.throws(() => parseIdxText(`${header}\n1,cap,0001-01\n`), /#parts/);
    });
  }

  test('only the first line is a header', () => {
    assert.deepEqual(parseIdxText('1,cap,0001-01\n#parts,900\n').parts, []);
    assert.deepEqual(parseIdxText('\n# a comment\n1,cap,0001-01\n').parts, []);
  });
});

// ny-slip-op 2024's shape: numbered pages in parts 0 and 1, slip opinions from part 2.
const H = '0f3a9c2e7b1d4a65';
const FILES = [
  `#parts,1019,31200(u)\n2,cl,1/${H}\n1018,cap,1018-01,zip=1:2:8\n`,
  `1019,cl,2/${H}\n6414,cap,6414-01,zip=3:4:8\n30001(u),cl,3/${H}\n`,
  `31200(u),cl,4/${H}\n35708(u),cl,5/${H}\n35708(u),cl,6/${H}\n50868(u),cap,50868-01\n`,
];
const readIdx = async (_slug, _volume, part) => (FILES[part] == null ? null : new TextEncoder().encode(FILES[part]));
const deps = { readIdx };

describe('a volume whose later part starts at 31200(u)', () => {
  const clusters = async (page) => (await idxEntriesJs('ny-slip-op', '2024', page, deps)).map((e) => e.cluster_id ?? e.case_file);

  test('a page in every part is found, in the JS reader the search snippets use', async () => {
    assert.deepEqual(await clusters(2), [1]);
    assert.deepEqual(await clusters(1019), [2]);
    assert.deepEqual(await clusters(6414), ['6414-01']);
    assert.deepEqual(await clusters('30001(u)'), [3]);
    assert.deepEqual(await clusters('35708(u)'), [5, 6]);
    assert.deepEqual(await clusters(7000), []);
  });

  test('the whole volume is every part\'s lines', async () => {
    const pages = (await volumeEntries('ny-slip-op', '2024', deps)).map((e) => e.page);
    assert.deepEqual(pages, ['2', '1018', '1019', '6414', '30001(u)', '31200(u)', '35708(u)', '35708(u)', '50868(u)']);
    assert.deepEqual(await volumeCaseFiles('ny-slip-op', '2024', '2024', deps), ['1018-01', '50868-01', '6414-01']);
  });

  test('a later part that doesn\'t come is an error, not a miss', async () => {
    const short = { readIdx: async (s, v, part) => (part === 2 ? null : readIdx(s, v, part)) };
    await assert.rejects(idxEntriesJs('ny-slip-op', '2024', '35708(u)', short), /Missing part 2/);
    assert.match((await readVolume('ny-slip-op', '2024', short)).lost.message, /Missing part 2/);
  });

  test('a header that can\'t be read is an error for a reader, and no hint for a prefetch', async () => {
    const bad = new TextEncoder().encode('#parts,900,\n1,cap,0001-01,zip=1:2:8\n');
    const one = { readIdx: async () => bad };
    await assert.rejects(idxEntriesJs('a2d', '31', 1, one), /#parts/);
    await assert.rejects(readVolume('a2d', '31', one), /#parts/);
    assert.equal(await idxZipHint(bad, 1), null);
  });

  test('a case at such a page has no address there, as before', async () => {
    const entries = await volumeEntries('ny-slip-op', '2024', deps);
    assert.deepEqual(casePlaces(entries, '2024', '2024', '50868-01'), []);
  });
});
