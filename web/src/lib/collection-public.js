// https://stare.pub/collection.json (#378): the collection's figures for anyone to read, from
// the same src/data/collection.json the pages use. schemas/collection.v1.schema.json describes
// it; change the two together. A new source or field keeps format 1. Renaming or removing one,
// or changing what it counts, takes format 2 and a schema of its own.
import { noScansCount } from '../../public/js/scans.js';
import { CC_BY_NC_ND, SOURCE } from './license.js';

// Each source's entry, by its id in collection.json's `sources`.
const ENTRIES = {
  cap: ({ cap }) => ({
    name: 'Caselaw Access Project',
    url: 'https://case.law/',
    decisions: cap.cases,
    first_year: cap.first_year,
    last_year: cap.last_year,
    volumes: cap.volumes,
    indexed_volumes: cap.indexed_volumes,
    volumes_without_scans: noScansCount(),
  }),
  courtlistener: ({ courtlistener }) => ({
    name: 'CourtListener bulk data',
    url: 'https://www.courtlistener.com/help/api/bulk-data/',
    decisions: courtlistener.records,
    export: courtlistener.export,
  }),
};

/** The public file's contents, from a src/data/collection.json. */
export function publicCollection(c) {
  const sources = Object.fromEntries(c.sources.map((id) => {
    if (!ENTRIES[id]) throw new Error(`collection.json: no public entry for the source ${id}; add it here and to the schema`);
    return [id, ENTRIES[id](c)];
  }));
  const sum = Object.values(sources).reduce((n, s) => n + s.decisions, 0);
  if (sum !== c.decisions) throw new Error(`collection.json: the sources add up to ${sum} decisions, not ${c.decisions}`);
  return {
    $schema: 'https://stare.pub/schemas/collection.v1.schema.json',
    format: 1,
    license: { ...CC_BY_NC_ND, source: SOURCE },
    index_version: c.index_version,
    index_generated_at: c.index_generated_at,
    decisions: c.decisions,
    first_year: c.first_year,
    last_year: c.last_year,
    sources,
  };
}
