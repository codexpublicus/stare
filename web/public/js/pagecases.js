// The cases at a page, and the address each has (#377).
//
// A case's address is `<slug>/<volume>/<page>-<n>`. Its page comes from its index line, never
// from CAP's file name: the name has the page CAP's scan puts the case on, and for a reprint,
// an orders section or a misnumbered page the official page is another one, where the index
// files the case as `<page>,cap,<slug>/<folder>/<file>,via=official:<slug>`. The build then
// leaves out the case's line at the scan's page when another case is officially there, so a
// case looked up by its name's page can open that other case: `0416-01` in njl/3 is 3 N.J.L.
// 850, and 3 N.J.L. 416 is `0009-02`.
//
// `n` is the number the file name ends with, as it always was, unless an earlier case at the
// page has that number (`0050-01` and `0051-01` are both officially at 3 N.J.L. 456); such a
// case takes the lowest number no case there has. An address with no number, or one no case
// has, opens the first in index order.
//
// Entries are idx.js's (lineEntry) or the WASM's `lookup_idx`'s, in the order a lookup gives
// them: the volume's own cases, aliases, CourtListener's records.

import { pageKey } from './pagekey.js';

/** Whether a `via` is an official page's (crates/stare/src/idx.rs, `is_official`). */
export const isOfficialVia = (via) => /^official:./.test(via || '');

/** Whether an entry is a case of the volume itself, at the scan's page or its official one. */
export const isOwn = (e) => e.source === 'cap' && (!e.reporter || isOfficialVia(e.via));

/** The number a case file ends with (`0647-02` is 2), else 1. */
export const fileSeq = (file) => parseInt(/-(\d+)$/.exec(String(file ?? ''))?.[1] ?? '1', 10) || 1;

/**
 * The CAP cases at a page, from its `entries`, each `{ file, folder, reporter, seq, own, via,
 * zip, entry }`: `seq` the number its address has, `reporter` null for a case of the volume's
 * own reporter on its own line. First the volume's own cases (`own`), all in one CAP folder,
 * the first one's; then the cases the page's other lines name, which are in another volume or
 * another folder of a split one. `cited` is the volume as cited; with `only`, a CAP folder
 * folded into another volume's file (`138-2`, in a3d/138.idx.gz), only its cases are given.
 */
export function numberedCases(entries, cited, only = false) {
  const volume = String(cited);
  const folderOf = (e) => e.folder || volume;
  const cap = (entries || []).filter((e) => e.source === 'cap');
  const first = only ? null : cap.find(isOwn);
  const folder = first ? folderOf(first) : volume;
  // A folder's own lines in another volume's file always name the folder.
  const inFolder = (e) => isOwn(e) && (only ? e.folder === volume : folderOf(e) === folder);
  const own = cap.filter(inFolder);
  const others = only ? [] : cap.filter((e) => !inFolder(e));
  const taken = new Set();
  const seqs = new Map();
  for (const e of own) {
    const n = fileSeq(e.case_file);
    if (taken.has(n)) continue;
    taken.add(n);
    seqs.set(e, n);
  }
  let free = 1;
  for (const e of [...own, ...others]) {
    if (seqs.has(e)) continue;
    while (taken.has(free)) free += 1;
    taken.add(free);
    seqs.set(e, free);
  }
  return [...own, ...others].map((e) => ({
    file: e.case_file, folder: folderOf(e), reporter: e.reporter || null, seq: seqs.get(e),
    own: inFolder(e), via: e.via || null, zip: e.zip || null, entry: e,
  }));
}

/** The case `seq` names among numberedCases's, or the first. */
export function pickNumbered(cases, seq = null) {
  return (seq !== null && cases.find((c) => c.seq === seq)) || cases[0] || null;
}

/**
 * Where a case file is in its volume: the addresses that open it, each `{ page, seq, first,
 * via, entries }` (`first` when the page alone opens it, `entries` the page's), its official
 * page first. Empty when the index doesn't list it. `entries` are the whole index file's, in order, `volume` the file's and `folder`
 * the case's CAP folder, the same but for a split volume's.
 */
export function casePlaces(entries, volume, folder, file) {
  const only = String(folder) !== String(volume);
  const pages = new Set(entries
    .filter((e) => isOwn(e) && e.case_file === file && (e.folder || String(volume)) === String(folder))
    .map((e) => e.page));
  const places = [];
  for (const page of pages) {
    // A label that starts with a digit (`380z`, in 22 Mass.) isn't a case's address.
    const key = pageKey(page);
    if (key === null) continue;
    const there = atPage(entries, page);
    const cases = numberedCases(there, folder, only);
    // Not always among the page's own: another folder's case can be first there.
    const hit = cases.find((c) => isOwn(c.entry) && c.folder === String(folder) && c.file === file);
    if (hit) places.push({ page: key, seq: hit.seq, first: hit === cases[0], via: hit.via, entries: there });
  }
  return places.sort((a, b) => Number(isOfficialVia(b.via)) - Number(isOfficialVia(a.via)));
}

// Where an entry goes among a page's (crates/stare/src/idx.rs, `Entry::rank`).
const rank = (e) => (e.source === 'cl' ? 2 : e.reporter ? 1 : 0);

/** The entries at `page` (as an entry has it, or a page key), in a lookup's order. */
export function atPage(entries, page) {
  const want = String(page);
  return entries.filter((e) => String(e.page) === want)
    .map((e, i) => [e, i])
    .sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1])
    .map(([e]) => e);
}
