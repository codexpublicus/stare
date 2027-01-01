// schema.org JSON-LD for the site's pages (#161): a WebSite on the home page
// and a Dataset on /data, built at build time and embedded as
// <script type="application/ld+json"> by components/JsonLd.astro. The figures
// come from collection.json, like every other figure on the site.
import { capCasesLabel, collection, courtListener, coverage, formatCount } from './collection.js';
import { CC0, CC_BY_NC_ND, CITARE, COURTS_DB, FREE_LAW_PROJECT, PUBLIC_DOMAIN_MARK, REPORTERS_DB, SOURCE } from './license.js';

export const SITE = 'https://stare.pub';

const publisher = {
  '@type': 'Organization',
  name: 'Codex Publicus',
  url: 'https://codexpublicus.org',
  email: 'info@codexpublicus.org',
};

export function webSite() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE}/#website`,
    name: 'stare.pub',
    url: `${SITE}/`,
    description:
      'Resolves U.S. case law citations to the full text of the case, and to the original scanned pages for cases from the Caselaw Access Project, from static files.',
    inLanguage: 'en-US',
    publisher,
    subjectOf: [
      { '@type': 'CreativeWork', name: 'llms.txt', url: `${SITE}/llms.txt`, encodingFormat: 'text/markdown' },
      { '@type': 'CreativeWork', name: 'OpenAPI description of the static files', url: `${SITE}/openapi.json`, encodingFormat: 'application/vnd.oai.openapi+json' },
    ],
  };
}

// What a CC BY-NC-ND part credits: stare.pub, the authoritative copy.
const creditText = `stare.pub (${SOURCE})`;

const capDataset = {
  '@type': 'Dataset',
  name: 'Caselaw Access Project',
  url: 'https://case.law/',
  license: CC0.url,
};

// Free Law Project's datasets some parts come from, each with its own licence and
// copyright notice (D65).
const upstream = (u) => ({
  '@type': 'Dataset',
  name: u.name,
  url: u.url,
  license: u.license.url,
  copyrightNotice: u.copyright,
  creator: FREE_LAW_PROJECT,
});

// citare's own supplements to reporters-db (data/reporters-local.json and
// data/laws-local.json), the project's, under CC BY-NC-ND (D67).
const citareSupplements = {
  '@type': 'Dataset',
  name: 'citare’s supplements to reporters-db',
  url: CITARE.url,
  license: CITARE.license.url,
  creditText,
  creator: publisher,
};

// CourtListener's bulk data, which CourtListener marks with the Public Domain Mark
// ("free of known copyright restrictions"). The CourtListener records stare.pub
// publishes carry the same mark, crediting CourtListener (D65).
const courtListenerDataset = {
  '@type': 'Dataset',
  name: 'CourtListener bulk data',
  url: 'https://www.courtlistener.com/help/api/bulk-data/',
  license: PUBLIC_DOMAIN_MARK.url,
  creator: FREE_LAW_PROJECT,
};

// The Dataset's parts, one per licence (#161): the CAP case files stare.pub
// republishes under CAP's CC0 terms, the CourtListener records under the Public
// Domain Mark each record states, and the citation index, the reporter map and
// the citare data bundle the project produces, under CC BY-NC-ND. The reporter map
// and the bundle name reporters-db (and the bundle courts-db) as what they are
// based on, with their licence (D65), and citare's own supplements (D67).
function parts() {
  return [
    {
      '@type': 'Dataset',
      '@id': `${SITE}/data/#cap-case-files`,
      name: 'Caselaw Access Project case files',
      description:
        `${capCasesLabel} from the Harvard Caselaw Access Project, one zip per reporter volume, ` +
        'republished under CAP’s CC0 terms.',
      url: 'https://data.stare.pub/cap/',
      license: CC0.url,
      isBasedOn: capDataset,
      publisher,
      distribution: [
        {
          '@type': 'DataDownload',
          name: 'A volume’s case files (Atlantic Reporter, Second Series, volume 31)',
          description: 'One zip per volume at https://data.stare.pub/cap/<slug>/<volume>.zip, with each case as json/<file>.json.',
          contentUrl: 'https://data.stare.pub/cap/a2d/31.zip',
          encodingFormat: 'application/zip',
          license: CC0.url,
        },
      ],
    },
    {
      '@type': 'Dataset',
      '@id': `${SITE}/data/#courtlistener-records`,
      name: 'CourtListener records',
      description:
        `${formatCount(courtListener.records)} case records from CourtListener’s bulk data (export of ${courtListener.export}), ` +
        'for cases the Caselaw Access Project doesn’t hold: one gzipped JSON file per case, in the CAP case shape ' +
        'plus a source block with CourtListener’s ids and URL. Each record states the Public Domain Mark 1.0 in its ' +
        '`license` and credits CourtListener, Free Law Project and the export in its `attribution`.',
      url: 'https://data.stare.pub/cl/c/',
      license: PUBLIC_DOMAIN_MARK.url,
      creditText: 'CourtListener (Free Law Project)',
      isBasedOn: courtListenerDataset,
      publisher,
      distribution: [
        {
          '@type': 'DataDownload',
          name: 'A CourtListener record (1 F.4th 1)',
          description: 'One file per case at https://data.stare.pub/cl/c/<cluster_id>/<hash>.json.gz, named by the index’s cl lines.',
          contentUrl: 'https://data.stare.pub/cl/c/4893133/62f253f296600fb7.json.gz',
          encodingFormat: 'application/gzip',
          license: PUBLIC_DOMAIN_MARK.url,
        },
      ],
    },
    {
      '@type': 'Dataset',
      '@id': `${SITE}/data/#citation-index`,
      name: 'stare.pub citation index',
      description:
        'The citation index stare.pub builds over the case files: one gzipped file per reporter volume ' +
        'mapping first pages to CAP case files and CourtListener records, with parallel citations from ' +
        'CourtListener’s citation table as aliases, the manifest naming the live build, and every build’s report.',
      url: `${SITE}/data/`,
      license: CC_BY_NC_ND.url,
      creditText,
      creator: publisher,
      publisher,
      distribution: [
        {
          '@type': 'DataDownload',
          name: 'Index manifest',
          description: 'The live index build: every reporter slug and the volumes held, and where the build’s files are.',
          contentUrl: 'https://idx.stare.pub/manifest.json',
          encodingFormat: 'application/json',
          license: CC_BY_NC_ND.url,
        },
        {
          '@type': 'DataDownload',
          name: 'Index build reports',
          contentUrl: 'https://idx.stare.pub/reports/index.json',
          encodingFormat: 'application/json',
          license: CC_BY_NC_ND.url,
        },
        {
          '@type': 'DataDownload',
          name: 'A volume’s citation index (Atlantic Reporter, Second Series, volume 31)',
          description: 'One file per volume at https://idx.stare.pub/<base><slug>/<volume>.idx.gz; lines are page,source,ref.',
          contentUrl: `https://idx.stare.pub/v/${collection.index_version}/a2d/31.idx.gz`,
          encodingFormat: 'application/gzip',
          license: CC_BY_NC_ND.url,
        },
      ],
    },
    {
      '@type': 'Dataset',
      '@id': `${SITE}/data/#reporter-map`,
      name: 'stare.pub reporter map',
      description:
        'Reporter abbreviations to the slugs the index and case files use, with volume ranges and URL templates. ' +
        'Most of the names, variations and editions come from Free Law Project’s reporters-db under its BSD 2-Clause licence, ' +
        'and the rest from citare’s own supplement to it. The file’s `sources` lists both, with what each contributes, ' +
        'and gives reporters-db’s commit, licence and copyright notice.',
      url: `${SITE}/reporters.json`,
      license: CC_BY_NC_ND.url,
      creditText,
      creator: publisher,
      publisher,
      isBasedOn: [upstream(REPORTERS_DB), citareSupplements],
      distribution: [
        {
          '@type': 'DataDownload',
          name: 'Reporter map',
          description: 'Reporter abbreviations to the slugs the index and case files use, with volume ranges and URL templates.',
          contentUrl: `${SITE}/reporters.json`,
          encodingFormat: 'application/json',
          license: CC_BY_NC_ND.url,
        },
      ],
    },
    {
      '@type': 'Dataset',
      '@id': `${SITE}/data/#citare-data`,
      name: 'citare data bundle',
      description:
        'The reporter, edition, law, journal and court tables the site’s citation finder loads, one binary file ' +
        'at https://stare.pub/data/citare/v1/citare-data-<hash>.bin.gz. Its sidecar, citare-data-<hash>.json ' +
        'next to it, gives its licence and its sources: Free Law Project’s reporters-db and courts-db, with their ' +
        'commits, BSD 2-Clause licence and copyright notices, and citare’s own supplements to reporters-db.',
      url: `${SITE}/data/citare/v1/`,
      license: CC_BY_NC_ND.url,
      creditText,
      creator: publisher,
      publisher,
      isBasedOn: [upstream(REPORTERS_DB), upstream(COURTS_DB), citareSupplements],
    },
  ];
}

export function dataset() {
  const hasPart = parts();
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    '@id': `${SITE}/data/#dataset`,
    name: 'stare.pub U.S. case law citation index and case text',
    description:
      `A citation index over U.S. case law, ${coverage}, with the case text, ` +
      'published as static files: one gzipped index file per reporter volume mapping first pages to cases, ' +
      'the CAP volumes’ case files as zips, and one gzipped JSON file per CourtListener record. The CAP case ' +
      'files are CC0 1.0, under CAP’s terms; each CourtListener record states the Public Domain Mark 1.0 ' +
      'CourtListener puts on its bulk data; the index and the reporter map are CC BY-NC-ND 4.0, with stare.pub as the source.',
    url: `${SITE}/data/`,
    isAccessibleForFree: true,
    inLanguage: 'en-US',
    keywords: ['case law', 'legal citations', 'United States', 'court opinions', 'Caselaw Access Project', 'CourtListener'],
    spatialCoverage: { '@type': 'Place', name: 'United States' },
    // The decision years the index build holds (web/scripts/collection.mjs reads them
    // before each site build), as a schema.org interval: "1658/2026".
    temporalCoverage: `${collection.first_year}/${collection.last_year}`,
    creator: publisher,
    publisher,
    isPartOf: { '@id': `${SITE}/#website` },
    isBasedOn: [capDataset, courtListenerDataset],
    hasPart,
    // The bundle's name changes with its content, so its part has no fixed download.
    distribution: hasPart.flatMap((part) => part.distribution ?? []),
  };
}

// The JSON for a <script type="application/ld+json">, with "<" escaped so no
// string in it can close the script element.
export function serialize(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
