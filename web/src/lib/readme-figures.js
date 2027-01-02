// The README's figures (#378), written between its `<!-- figures:<name> -->` markers from the
// same collection.json the pages use. web/scripts/collection.mjs rewrites them, and
// web/tests/collection.test.js fails when the README's differ from the data file's.
import { noScansCount } from '../../public/js/scans.js';
import { figures, formatCount } from './collection-figures.js';

/** Each marked part of the README, by name. */
export function readmeFigures(c) {
  const { cap, courtlistener: cl } = c;
  const f = figures(c);
  return {
    total: `**${f.decisionsLabel}** (${formatCount(c.decisions)}) from ${f.yearSpan}, in index ${c.index_version}.`,
    cap: [
      `- **${f.capCasesLabel}** (${formatCount(cap.cases)}) decided from ${cap.first_year} to ${cap.last_year}`,
      `- **${formatCount(cap.volumes)} reporter volumes**, ${cap.indexed_volumes === cap.volumes ? 'all' : formatCount(cap.indexed_volumes)} of them in the live index, with
  scanned page images and ALTO OCR for all but ${noScansCount()} of them`,
    ].join('\n'),
    courtlistener: [
      `- **${formatCount(cl.records)} case records** for cases CAP doesn't hold, from the export of ${cl.export}, at`,
      "  `data.stare.pub/cl/c/<cluster_id>/<hash>.json.gz` and named by the index's `cl`",
      `  lines; text only`,
    ].join('\n'),
  };
}

/** `text` with every marked part rewritten; throws if a marker is missing. */
export function withReadmeFigures(text, c) {
  let out = text;
  for (const [name, body] of Object.entries(readmeFigures(c))) {
    const open = `<!-- figures:${name} -->\n`;
    const close = `<!-- /figures:${name} -->`;
    const from = out.indexOf(open);
    const to = out.indexOf(close, from);
    if (from < 0 || to < 0) throw new Error(`README.md: no figures:${name} markers`);
    out = `${out.slice(0, from + open.length)}${body}\n${out.slice(to)}`;
  }
  return out;
}

// A count ("6.9M", "7.7 million", "863,228"), outside a dated measurement.
const COUNT = /\b\d[\d.]*\s*(?:million|M)\b|\b\d{1,3}(?:,\d{3})+\b/;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;

/**
 * The README's lines that give a figure outside the markers: any count of a thousand or more
 * on a line with no date (a dated measurement is history), and the current index version or
 * CourtListener export date, which the next index replaces.
 */
export function typedFigures(text, c) {
  return text
    .replace(/<!-- figures:(\w+) -->[\s\S]*?<!-- \/figures:\1 -->/g, '')
    .split('\n')
    .filter((line) => (COUNT.test(line) && !DATE.test(line)) || line.includes(c.index_version) || line.includes(c.courtlistener.export));
}
