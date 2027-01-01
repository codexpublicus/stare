// The cases at a page and how an address names each (#377): CAP's file name has the page of
// the scan, which for a reprint or a misnumbered page isn't the official one, so a case is
// looked up by its file in the volume's index and named by the page the index gives it. The
// lines are 3 N.J.L.'s (fixtures/official-pages/, build v2026.11.05.3) and hand-made ones.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { atPage, casePlaces, numberedCases, pickNumbered } from '../public/js/pagecases.js';
import { idxZipHint, placeOfFile, parseIdxText, lineEntry, volumeCaseFiles, volumeEntries } from '../public/js/idx.js';
import { casesAt, pageSuggestions } from '../public/js/suggest.js';
import { caseReader } from '../public/js/snippets.js';
import { casePreview, resolveFile } from '../public/js/resolve.js';
import { applyPlaces, caseIdentity, checkCitation, citedCaseHtml, pageCases, pageResult, seqSuffix } from '../public/js/citations.js';
import { normalizeManifest } from '../public/js/manifest.js';
import { wasm } from './wasm-node.js';

const NJL = readFileSync(new URL('./fixtures/official-pages/njl-3.idx', import.meta.url), 'utf8');
const entriesOf = (text) => parseIdxText(text).lines.map(lineEntry).filter(Boolean);
const njl = entriesOf(NJL);
const at = atPage;
const brief = (cases) => cases.map((c) => [c.file, c.seq]);
const bytes = (text) => new TextEncoder().encode(text);

describe('numberedCases', () => {
  test('the case officially at a page, not the one the scan puts there', () => {
    assert.deepEqual(brief(numberedCases(at(njl, 850), '3')), [['0416-01', 1]]);
    assert.deepEqual(brief(numberedCases(at(njl, 416), '3')), [['0009-02', 2]]);
  });

  test('several cases officially at a page: a file keeps its own number where it can', () => {
    assert.deepEqual(brief(numberedCases(at(njl, 456), '3')), [['0048-02', 2], ['0050-01', 1], ['0051-01', 3]]);
    assert.deepEqual(brief(numberedCases(at(njl, 405), '3')), [['0001-01', 1], ['0002-01', 3], ['0002-02', 2]]);
  });

  test("the volume's own cases keep their numbers, and one officially there too takes a free one", () => {
    const own = entriesOf('653,cap,0653-01\n653,cap,0653-02\n653,cap,a2d/347/0651-01,via=official:a2d\n');
    assert.deepEqual(brief(numberedCases(own, '347')), [['0653-01', 1], ['0653-02', 2], ['0651-01', 3]]);
  });

  test('two files CAP gives one number to are two numbers', () => {
    const own = entriesOf('899,cap,899-A-01\n899,cap,899-C-01\n');
    assert.deepEqual(brief(numberedCases(own, '252')), [['899-A-01', 1], ['899-C-01', 2]]);
  });

  test("other volumes' cases come after the page's own, and aren't among them", () => {
    const e = entriesOf('647,cap,0647-01\n647,cap,neb/128/0790-01,via=cl:5\n');
    assert.deepEqual(numberedCases(e, '31').map((c) => [c.file, c.seq, c.own, c.reporter, c.folder]),
      [['0647-01', 1, true, null, '31'], ['0790-01', 2, false, 'neb', '128']]);
  });

  test("a split volume's other folder has its own numbers", () => {
    const e = entriesOf('8,cap,0008-01\n8,cap,138-2/0008-01\n');
    assert.deepEqual(numberedCases(e, '138').map((c) => [c.folder, c.seq, c.own]), [['138', 1, true], ['138-2', 2, false]]);
    assert.deepEqual(brief(numberedCases(e, '138-2', true)), [['0008-01', 1]]);
    // An official page of a case in that folder is the folder's too.
    const tca = entriesOf('317,cap,tca/11-2/0325-01,via=official:tca\n');
    assert.deepEqual(brief(numberedCases(tca, '11-2', true)), [['0325-01', 1]]);
  });

  test('pickNumbered: the number asked for, else the first', () => {
    const cases = numberedCases(at(njl, 456), '3');
    assert.equal(pickNumbered(cases, 3).file, '0051-01');
    assert.equal(pickNumbered(cases, null).file, '0048-02');
    assert.equal(pickNumbered(cases, 9).file, '0048-02');
  });
});

describe('casePlaces', () => {
  const place = (file) => casePlaces(njl, '3', '3', file).map((p) => [p.page, p.seq, !!p.via]);
  test('a file is at its official page first, then where the scan has it if nothing else is there', () => {
    assert.deepEqual(place('0416-01'), [[850, 1, true]]);
    assert.deepEqual(place('0009-02'), [[416, 2, true], [9, 2, false]]);
    assert.deepEqual(place('0418-01'), [[852, 1, true], [418, 1, false]]);
    assert.deepEqual(place('0051-01'), [[456, 3, true], [51, 1, false]]);
  });

  test("a file the index doesn't list is nowhere", () => {
    assert.deepEqual(place('0416-02'), []);
  });

  test('a labelled page is a place', () => {
    assert.deepEqual(casePlaces(entriesOf('xxix,cap,xxix-02\n'), '1', '1', 'xxix-02').map((p) => [p.page, p.seq]), [['xxix', 2]]);
  });

  // 1 N.C. (nc/1 and its other folders): page 109 is where the scan of another folder has a
  // case, and officially 0110-01's.
  test("a case officially at a page where another folder's case comes first", () => {
    const nc = entriesOf('109,cap,1-3/0109-01\n109,cap,nc/1/0110-01,via=official:nc\n110,cap,0110-02\n');
    assert.deepEqual(casePlaces(nc, '1', '1', '0110-01').map((p) => [p.page, p.seq, p.first]), [[109, 2, false]]);
    assert.equal(pickNumbered(numberedCases(at(nc, 109), '1'), 2).file, '0110-01');
  });

  test('every case of the volume opens again from the address it is given', () => {
    const files = new Set(njl.filter((e) => e.source === 'cap').map((e) => e.case_file));
    for (const file of files) {
      for (const p of casePlaces(njl, '3', '3', file)) {
        assert.equal(pickNumbered(numberedCases(at(njl, p.page), '3'), p.seq).file, file, `${p.page}-${p.seq}`);
      }
    }
  });
});

// The vectors crates/stare/src/idx.rs reads too, so the site and the CLI give a case one address.
describe('case addresses, shared with the CLI', () => {
  const { vectors } = JSON.parse(readFileSync(new URL('../../crates/stare/tests/fixtures/case-addresses.json', import.meta.url), 'utf8'));
  for (const v of vectors) {
    test(v.name, () => {
      const entries = entriesOf(v.lines.join('\n'));
      for (const [folder, file, want] of v.cases) {
        const [p] = casePlaces(entries, v.volume, folder, file);
        assert.deepEqual(p ? [p.page, p.seq] : null, want, `${folder}/${file}`);
        if (!p) continue;
        const only = folder !== v.volume;
        const back = pickNumbered(numberedCases(at(entries, p.page), folder, only), p.seq);
        assert.deepEqual([back.folder, back.file], [folder, file]);
      }
    });
  }
});

// a3d/138-2's cases are in a3d/138.idx.gz; 8-01 is a case of each folder, with its own span.
const SPLIT = '8,cap,0008-01,zip=1:2:8\n8,cap,138-2/0008-01,zip=7:2:8\n300,cap,0300-01,zip=3:2:8\n'
  + '300,cap,a3d/138-2/0310-01,via=official:a3d,zip=9:2:8\n';
const splitManifest = () => normalizeManifest({
  format: 2, idx: 1, reporters: { a3d: ['138', '138-2'] }, parts: { a3d: { 138: [{ volume: '138', first: 1, last: 300 }, { volume: '138-2', first: 1, last: 400 }] } },
});

describe('a folder folded into its number\'s index file', () => {
  const log = [];
  const deps = {
    ...reader('', log),
    manifest: splitManifest(),
    readIdx: async (r, v) => { log.push(`idx ${r}/${v}`); return v === '138' ? bytes(SPLIT) : null; },
  };
  test('resolveFile opens the folder\'s own case, at its official page', async () => {
    const r = await resolveFile('a3d', '138-2', '0310-01', () => {}, deps);
    assert.deepEqual([r.volume, r.caseFile, r.page, r.seq, r.allCases, r.caseData.name], ['138-2', '0310-01', 300, 1, ['0310-01'], 'case at 9']);
    const same = await resolveFile('a3d', '138-2', '0008-01', () => {}, deps);
    assert.deepEqual([same.volume, same.caseData.name], ['138-2', 'case at 7']);
  });

  test('placeOfFile reads the number\'s file', async () => {
    const p = await placeOfFile('a3d', '138-2', '0310-01', deps);
    assert.deepEqual([p.page, p.seq], [300, 1]);
  });

  test('a card\'s snippet reads the folder\'s case', async () => {
    const spans = [];
    const volumes = [];
    for (const route of ['a3d/138-2/300', 'a3d/138-2/8', 'a3d/138/8']) {
      const read = await caseReader(route, {
        manifest: splitManifest(),
        idxEntries: async (r, v, page) => { volumes.push(v); return v === '138' ? at(entriesOf(SPLIT), page) : null; },
        readSpan: async (url, span) => { spans.push([url.replace(/^.*\/cap\//, ''), span.offset]); return { text: '{}' }; },
      });
      await read();
    }
    assert.deepEqual(volumes, ['138', '138', '138']);
    assert.deepEqual(spans, [['a3d/138-2.zip', 9], ['a3d/138-2.zip', 7], ['a3d/138.zip', 1]]);
  });
});

describe('the index file in JS', () => {
  const readIdx = async (r, v, part) => (`${r}/${v}/${part}` === 'njl/3/0' ? bytes(NJL) : null);
  test("a volume's case files include those only at an official page, for the arrows", async () => {
    const files = await volumeCaseFiles('njl', '3', '3', { readIdx });
    const i = files.indexOf('0416-01');
    assert.deepEqual(files.slice(i - 1, i + 2), ['0415-01', '0416-01', '0417-01']);
    assert.equal(new Set(files).size, files.length);
  });

  test('every part of a volume is read, and a volume with no index file is null', async () => {
    const parts = { 0: '#parts,900\n5,cap,0005-01\n', 1: '900,cap,0900-01\n' };
    const split = async (r, v, part) => (v === '7' ? bytes(parts[part]) : null);
    assert.deepEqual((await volumeEntries('x', '7', { readIdx: split })).map((e) => e.case_file), ['0005-01', '0900-01']);
    assert.equal(await volumeEntries('x', '8', { readIdx: split }), null);
  });

  test('the prefetch follows the number in the address', async () => {
    assert.equal((await idxZipHint(bytes(NJL), 456, null, { volume: '3', seq: 1 })).caseFile, '0050-01');
    assert.equal((await idxZipHint(bytes(NJL), 850, null, { volume: '3', seq: 1 })).caseFile, '0416-01');
  });
});

// The index and the zip behind resolveFile, and what it asked for.
function reader(text = NJL, log = []) {
  return {
    log,
    manifest: normalizeManifest({ format: 2, idx: 1, reporters: { njl: ['3'] } }),
    readIdx: async (r, v, part) => { log.push(`idx ${r}/${v}.${part}`); return r === 'njl' && v === '3' ? bytes(text) : null; },
    readSpan: async (r, f, span) => {
      log.push(`span ${r}/${f} ${span.offset}`);
      const raw = bytes(JSON.stringify({
        id: 1, name: `case at ${span.offset}`, name_abbreviation: 'x', decision_date: '1811-09', citations: [],
        court: { name: 'c' }, jurisdiction: { name_long: 'New Jersey' }, casebody: { head_matter: '', opinions: [] },
      }));
      return { raw, text: new TextDecoder().decode(raw), total: 500000 };
    },
    wasm: async () => wasm,
  };
}

describe('resolveFile', () => {
  const noStatus = () => {};
  test('opens the file named, at its official page, with the note saying so', async () => {
    const deps = reader();
    const r = await resolveFile('njl', '3', '0416-01', noStatus, deps);
    assert.deepEqual([r.caseFile, r.page, r.seq, r.volume, r.caseData.name], ['0416-01', 850, 1, '3', 'case at 493346']);
    assert.deepEqual(r.alias, { via: 'official:njl', reporter: 'njl', volume: '3', page: 850 });
    assert.deepEqual(r.allCases, ['0416-01']);
    // The index file and the case, nothing else.
    assert.deepEqual([...new Set(deps.log)], ['idx njl/3.0', 'span njl/3 493346']);
  });

  test("the other way round: the case officially at the first one's scan page", async () => {
    const r = await resolveFile('njl', '3', '0009-02', noStatus, reader());
    assert.deepEqual([r.caseFile, r.page, r.seq], ['0009-02', 416, 2]);
    assert.deepEqual(r.places.map((p) => [p.page, p.seq]), [[416, 2], [9, 2]]);
  });

  test('on a page with several cases, the one named, with the others listed', async () => {
    const r = await resolveFile('njl', '3', '0051-01', noStatus, reader());
    assert.deepEqual([r.caseFile, r.page, r.seq], ['0051-01', 456, 3]);
    assert.deepEqual(r.allCases, ['0048-02', '0050-01', '0051-01']);
    assert.deepEqual(r.cases.map((c) => c.seq), [2, 1, 3]);
  });

  test('a case at its own page has no note', async () => {
    const r = await resolveFile('njl', '3', '0653-01', noStatus, reader('653,cap,0653-01,zip=5:6:8\n'));
    assert.deepEqual([r.page, r.seq, r.alias], [653, 1, null]);
  });

  test("a case officially at a page where another folder's case comes first", async () => {
    const text = '109,cap,3-2/0109-01,zip=1:2:8\n109,cap,njl/3/0110-01,via=official:njl,zip=5:6:8\n';
    const r = await resolveFile('njl', '3', '0110-01', noStatus, reader(text));
    assert.deepEqual([r.caseFile, r.page, r.seq, r.allCases, r.caseData.name], ['0110-01', 109, 2, ['0110-01'], 'case at 5']);
  });

  test("a file the index doesn't list is an error, and nothing is read for it", async () => {
    const deps = reader(NJL.split('\n').filter((l) => !l.includes('0416-01')).join('\n'));
    await assert.rejects(resolveFile('njl', '3', '0416-01', noStatus, deps), /index doesn't list the case this link names/);
    assert.ok(!deps.log.some((l) => l.startsWith('span')));
  });

  test("in a split volume the case's bytes don't wait for the later parts", async () => {
    const parts = ['#parts,900\n653,cap,0653-01,zip=5:6:8\n', '900,cap,njl/3/0653-01,via=official:njl,zip=5:6:8\n'];
    const base = reader('');
    let started;
    const span = new Promise((r) => { started = r; });
    const deps = {
      ...base,
      // The later part arrives only once the case is being read, or never.
      readIdx: async (r, v, part) => { if (part) await span; return bytes(parts[part]); },
      readSpan: async (...args) => { started(); return base.readSpan(...args); },
    };
    const timeout = new Promise((_, reject) => { setTimeout(() => reject(new Error('the case waited for part 1')), 1000).unref(); });
    const r = await Promise.race([resolveFile('njl', '3', '0653-01', noStatus, deps), timeout]);
    assert.deepEqual([r.page, r.seq], [900, 1]);
  });

  // us/535 is in three files; `bad` of them fail, in each way one can.
  const partial = (bad, how) => ({
    ...reader(),
    readIdx: async (r, v, part) => {
      if (bad.includes(part)) return how();
      return bytes(['#parts,900,1000\n1,cap,0001-01,zip=5:6:8\n700,cap,0700-01,zip=6:6:8\n',
        '900,cap,njl/3/0700-01,via=official:njl,zip=6:6:8\n', '1000,cap,1000-01,zip=8:6:8\n'][part]);
    },
  });
  const FAILS = {
    'a network error': async () => { throw new TypeError('fetch failed'); },
    'a missing file': async () => null,
    'bytes that are not gzip': async () => new Uint8Array([0x1f, 0x8b, 1, 2, 3]),
  };
  for (const [name, how] of Object.entries(FAILS)) {
    test(`a later index part lost to ${name} leaves the cases the others list`, async () => {
      const r = await resolveFile('njl', '3', '0001-01', noStatus, partial([1, 2], how));
      assert.deepEqual([r.caseFile, r.page, r.seq, r.caseData.name], ['0001-01', 1, 1, 'case at 5']);
      const later = await resolveFile('njl', '3', '1000-01', noStatus, partial([1], how));
      assert.deepEqual([later.caseFile, later.page], ['1000-01', 1000]);
      // Its official page is in the lost part: it opens where the scan has it.
      const scan = await resolveFile('njl', '3', '0700-01', noStatus, partial([1], how));
      assert.deepEqual([scan.caseFile, scan.page, scan.alias], ['0700-01', 700, null]);
      // Not in the parts that came: the index may still list it, so it's not "not listed".
      await assert.rejects(resolveFile('njl', '3', '1000-01', noStatus, partial([2], how)), /Couldn't reach the server/);
      const deps = partial([1], how);
      assert.equal((await placeOfFile('njl', '3', '1000-01', deps)).page, 1000);
      await assert.rejects(placeOfFile('njl', '3', '0950-01', deps));
    });
  }

  test('a build without the unified index opens the file named or nothing', async () => {
    const old = (allCases, volume = '3') => ({
      ...reader(), manifest: normalizeManifest({ format: 2, reporters: { njl: ['3'] } }),
      locateCases: async () => ({ volume, allCases }),
    });
    const no = /index doesn't list the case this link names/;
    await assert.rejects(resolveFile('njl', '3', '0416-02', noStatus, old(['0416-01'])), no);
    await assert.rejects(resolveFile('njl', '3', '0416-01', noStatus, old(['0416-01'], '3-2')), no);
    // The file named is there: its zip is asked for.
    const real = globalThis.fetch;
    const asked = [];
    globalThis.fetch = async (url) => { asked.push(new URL(url).pathname); throw new TypeError('offline'); };
    try {
      await assert.rejects(resolveFile('njl', '3', '0416-01', noStatus, old(['0416-01'])), /Couldn't reach the server/);
    } finally {
      globalThis.fetch = real;
    }
    assert.ok(asked.some((p) => p.endsWith('/njl/3.zip')), asked.join());
  });

  test("an index that can't be reached says that instead", async () => {
    const deps = { ...reader(), readIdx: async () => { throw new TypeError('fetch failed'); } };
    await assert.rejects(resolveFile('njl', '3', '0416-01', noStatus, deps), /Couldn't reach the server/);
  });
});

describe('what links to a case', () => {
  const lookup = async (r, v, page) => at(njl, page);
  test('a cited case at an official page links to that page', () => {
    const cases = pageCases('njl', '3', '456', at(njl, 456));
    assert.deepEqual(cases.map((c) => [c.ref.caseFile, c.slug, c.volume, c.page, c.seq]), [
      ['0048-02', 'njl', '3', '456', 2], ['0050-01', 'njl', '3', '456', 1], ['0051-01', 'njl', '3', '456', 3],
    ]);
    // Named as crates/stare/src/parallel.rs names them, by file.
    assert.deepEqual(cases.map((c) => c.id), ['njl/3/48-2', 'njl/3/50', 'njl/3/51']);
  });

  test('a number 1 that is not the first at its page is written out', () => {
    assert.equal(seqSuffix(null), '');
    assert.equal(seqSuffix(1), '-01');
    assert.equal(seqSuffix(2), '-02');
    const own = pageCases('a2d', '31', '657', entriesOf('657,cap,0657-01\n657,cap,0657-02\n'));
    assert.deepEqual(own.map((c) => c.seq), [null, 2]);
  });

  test('a citation of a page with several links to the first by its number', async () => {
    const cite = { raw: '3 N.J.L. 456', type: 'FullCaseCitation', slug: 'njl', harvard_slug: 'njl', volume: 3, page: '456', reporter: 'N.J.L.', externalUrl: null, caseLinks: [] };
    const info = await checkCitation(cite, async () => true, async (s, v, p) => pageResult(at(njl, Number(p)), s, v, p));
    assert.equal(info.seq, 2);
    assert.equal(caseIdentity(info), 'njl/3/48-2');
    assert.match(citedCaseHtml(info, (c) => `/#${c.slug}/${c.volume}/${c.page}${seqSuffix(c.seq) || '-01'}`), /href="\/#njl\/3\/456-02"/);
  });

  test("another volume's case links to the page its own index has it at", async () => {
    const readIdx = async (r, v, part) => (`${r}/${v}/${part}` === 'njl/3/0' ? bytes(NJL) : null);
    const manifest = reader().manifest;
    const placeOf = (r, f, file) => placeOfFile(r, f, file, { readIdx, manifest });
    const entry = (file, seq) => ({
      raw: file, resolvable: true, slug: 'njl', volume: '3', page: String(Number(file.slice(0, 4))), seq,
      aliasOf: { slug: 'njl', folder: '3', caseFile: file },
    });
    // As pageCases names an alias's case, by its file: the scan's page.
    const [alias] = pageCases('a', '43', '66', entriesOf('66,cap,njl/3/0416-01,via=cl:1\n'));
    assert.deepEqual([alias.slug, alias.volume, alias.page], ['njl', '3', '416']);
    const plain = { raw: 'x', resolvable: true, slug: 'a', volume: '43', page: '66', seq: null, aliasOf: { slug: 'njl', folder: '3', caseFile: '0416-01' } };
    const got = await applyPlaces([entry('0416-01', null), entry('0050-01', null), entry('0009-02', 2), plain], placeOf);
    assert.deepEqual(got.map((c) => [c.slug, c.page, c.seq]), [['njl', '850', null], ['njl', '456', 1], ['njl', '416', 2], ['a', '66', null]]);
    // The index can't be read: the link stays, and the check goes on.
    assert.equal((await applyPlaces([entry('0416-01', null)], async () => { throw new TypeError('fetch failed'); }))[0].page, '416');
  });

  test('the search boxes suggest every case officially at a page', () => {
    assert.deepEqual(casesAt(at(njl, 456), '3').map((c) => [c.kind, c.seq, c.caseFile]),
      [['cap', 2, '0048-02'], ['cap', 1, '0050-01'], ['cap', 3, '0051-01']]);
    assert.deepEqual(pageSuggestions(njl, '850', 8, '3')[0].cases.map((c) => c.caseFile), ['0416-01']);
  });

  test("a search card's snippet and a hover preview read the case the route opens", async () => {
    const manifest = normalizeManifest({ format: 2, idx: 1, reporters: { njl: ['3'] } });
    const spans = [];
    const read = await caseReader('njl/3/456-03', {
      manifest, idxEntries: lookup, readSpan: async (url, span) => { spans.push(span.offset); return { text: '{}' }; },
    });
    await read();
    const { readSpan } = reader(NJL, spans);
    await casePreview('njl', '3', 456, 1, { manifest, idxEntries: lookup, readSpan, wasm, fresh: true });
    assert.deepEqual(spans, [63392, 'span njl/3 61990']);
  });
});
