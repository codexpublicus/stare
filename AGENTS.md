# Codex Publicus — Agent Context

## Project Overview

**Codex Publicus** (stare.pub) is a free, serverless, publicly accessible system for resolving and searching U.S. case law citations. All interfaces are static files on object storage — no backend, no API, no database to run.

**Mission**: Preserve the complete Harvard Caselaw Access Project (CAP) dataset — full text, OCR data, and scanned reporter volumes — and build a permanent, open citation resolution and search system over that data.

## Repository Structure

```
crates/stare        — core lookup library (index parsing, zip/case extraction, resolve) and the
                      readers and writers for the published formats
crates/stare-cli     — the `stare` binary: `stare_cli::engine` (the lookups behind `stare resolve`
                      and `stare check`, as a library) and `stare_cli::mcp` (`stare mcp`, #162)
skills/stare-citations — the agent skill for `stare mcp`, shipped in the release archives
crates/stare-site    — `stare-site export-citare-data` and `export-reporters`: the site build's
                      citare data bundle and /reporters.json
crates/stare-wasm    — wasm-bindgen bindings for the website (same core as the CLI)
data/                — committed index files (e.g. a2d/31.bin) and other build artifacts
web/                 — Astro site: landing, about, brief checker, search, case viewer, data,
                      updates and the self-host page
mirror-kit/          — the self-hosted copy's server configurations and operator README
worker/              — the Worker's script: a 404 for non-navigation requests no file matches
docs/plans/checklist.md             — The original master checklist, history; Current Status below is current
docs/plans/cap-preservation-plan.md — Original plan: outreach, risk assessment, data sources
docs/plans/static-case-law-mirror.md — Mirror of static.case.law: status, file formats, aria2 setup
docs/plans/extraction-plan.md       — Citation index + data pipeline: bin index, R2 layout, WASM client
docs/plans/search-plan.md           — Search + data products: RoaringBuckets, DuckLake, comparisons
```

### The data build: the index builder

The producer side moved with its history (#163) to the index builder, a separate private
repository: `stare-admin` (the index build, `build-manifest`, `build-report`, `build-idx`),
the archival PDF and CourtListener pipelines, the aria2 mirror job and tar audit, the
operator tasks (`index-build`, `index-publish`, `cl-fetch`, `cl-build`, `cl-test`,
`archival-*`) and their runbooks. Its own AGENTS.md covers them.

This repo is the reader: the site, the CLI, stare-wasm, `crates/stare` with the readers
and writers for every published format (the per-volume index, the manifest, records), and
the format specs, including `schemas/` for the build report and `reports/index.json` that
`/data` reads. `stare::schemas` compiles them in, and the index builder's report test validates
against that at its pinned rev. A
change to a published format lands here first, in the format's reader, writer and the docs
below; the index builder pins `crates/stare` by a site release tag (`vYYYY.MM.DD.N`) and picks
it up when it bumps the pin, so a change it needs ships in a release first.
The index builder depends on stare, never the other way round, and nothing here may depend on
it. stare's CI builds no pipeline.

## Architecture

Three interfaces to the same data, all static files:

| Interface | Purpose | Size | Consumer |
|-----------|---------|------|----------|
| **Citation index** (`.idx.gz` per volume) | Citation → text + PDF | ~44 MB | MCP server, CLI, website |
| **RoaringBuckets search** (bitmaps) | Full-text + structured search | ~3-7 GB | Serverless website |
| **DuckLake** (Parquet + DuckDB catalog) | SQL queries, bulk analysis | ~25-35 GB | Researchers, data science |

### R2 Object Layout

```
/index/manifest.json              — the live build's manifest plus `base` (`v/<version>/`), short max-age (crates/stare/src/manifest.rs)
/index/v/{version}/{reporter}/{vol}.idx.gz   — the unified index: `page,source,ref` lines for every source, gzip (application/gzip, no Content-Encoding); immutable
/index/v/{version}/{reporter}/{vol}.{n}.idx.gz — later parts of a volume split past 1,000 lines; immutable
/index/v/{version}/{reporter}/{vol}.bin    — CAP-only citation lookup (page offset → case file), kept for one release beside .idx.gz; immutable
/index/v/{version}/{reporter}/{vol}.multi  — pages with several cases, likewise; immutable
/index/v/{version}/manifest.json  — the build's own manifest (no `base`)
/index/v/{version}/report.json    — the build's report (schemas/index-report.v1.schema.json); immutable
/index/reports/index.json         — every published build's report totals, oldest first (schemas/reports-index.v1.schema.json); charted at stare.pub/data
/index/{reporter}/{vol}.bin       — the pre-versioning index, for clients that ignore `base`
/index/reporters.json             — planned, never published; the reporter map is stare.pub/reporters.json (#161, below)
/cap/{reporter}/{vol}.zip         — case text JSONs (codex-data bucket, served at data.stare.pub/cap)
/cl/c/{cluster_id}/{hash}.json.gz — one CourtListener record, CAP's case JSON shape plus `source` (codex-data, data.stare.pub/cl); immutable
/data/{reporter}/{vol}.tar        — page images + ALTO OCR (range requests via tar.csv)
/data/{reporter}/{vol}.tar.csv    — tar byte offset manifest
/pdf/{jur}/{reporter}/{vol}.pdf   — our archival PDF of the volume (codex-data, data.stare.pub/pdf; D120, D122); immutable
/pdf/{jur}/{reporter}/{vol}.json  — its manifest: provenance, SHA-256, size, pages and their METS ORDERs, bookmarks
/pdf/manifest.json                — the index of every CAP volume, with its PDF or under no_scans; max-age 60
/search/...                       — RoaringBuckets bitmap index
/ducklake/...                     — DuckLake Parquet + catalog
```

### The unified index (`crates/stare/src/idx.rs`)

One gzipped text file per volume as cited, for every source (`docs/plans/courtlistener-mirror.md`,
"Index"; measured in #110). Each line is `page,source,ref`:

- `page`: a number, or a CAP page label lowercased (`xxix`, `supp. 1`).
- `cap` lines: `ref` is the case file in the volume's zip (`0647-01`). A volume CAP split
  over several folders is one file under the number as cited, and a case from another
  folder names it: `138-2/1012-01` is in `a3d/138-2.zip`.
- `cl` lines: `ref` is `<cluster_id>/<hash>`, the record below.
- Lines sharing a page keep CAP's first; readers show the first. A `cl` line on a page CAP
  has a case on is an alias for that case.
- Aliases (#151): a `cap` ref can name a case in another volume, `<slug>/<folder>/<file>`,
  with trailing `key=value` fields; `via=cl:<cluster>` says it came from CourtListener's
  `citations` table (publisher, scraper and import metadata, never eyecite, never
  `html_with_citations` or the citation-map): `287,cap,neb/128/0783-01,via=cl:8077312`
  in `n-w/260.idx.gz`. `via=nominative:us` files a case in U.S. Reports
  volumes 1 to 90 under its early reporter's name and volume as well (`wall/22.idx.gz`:
  `238,cap,us/89/0238-01,via=nominative:us`), labelled "Resolved as the U.S. Reports under
  its reporter's name". `via=official:<slug>` files a case whose
  official citation gives another page than CAP's scan numbers it by (a reprint paged
  differently, an orders section CAP numbers on from the opinions, a misnumbered page) at
  its official page, in its own volume (`us/8.idx.gz`: `29,cap,us/8/0018-01,via=official:us`,
  `8 U.S. 29` at the reprint's page 18; `ohio/20.idx.gz`:
  `119,cap,ohio/20/0101-01,via=official:ohio`), labelled "Resolved by the reporter's official
  page; CAP's scan numbers the case on another page"; the build leaves out an own line at a
  page another case is officially at. A page's own CAP cases sort before its aliases, and aliases before
  `cl` lines, so CAP's case wins (#160). Readers label a link that came through one
  "Resolved through CourtListener's citation metadata" and never call it verified. CAP
  case files can hold a comma (`11, 12-01`) or `=` (`1265=1275-01`), so fields are parsed
  only from the end of a line. The manifest's `aliases` lists volumes whose file has only
  aliases; they aren't in `reporters`, and a miss in one links out like any volume
  stare.pub doesn't hold. Readers from before aliases skip the lines as malformed and
  ignore `aliases`, so the format stays `idx: 1`.
- Zip spans (D180, #313): a `cap` line, an alias's too, can end with
  `zip=<offset>:<length>:<method>`, where its case JSON's entry is in the zip the ref names
  (the first byte of compressed data past the local header, the compressed length, 8 for
  deflate or 0 for stored): `51,cap,0051-01,zip=39997:8435:8`. The index builder writes it
  after `via` from v2026.11.05.3. `idx::ZipSpan` parses it onto `Entry::zip`, `line()`
  writes it, and `EntryView` (so `lookup_idx`) hands it to JS as `{ offset, length,
  method }`; a value that isn't a span is dropped without losing the line. Optional, so the
  format stays `idx: 1`.
- A part ends at the first page boundary after 1,000 lines; part 0 then starts with
  `#parts,<first page of part 1>,...`, and readers fetch the part a page falls in.
  A part can start at a label that begins with a digit (`31200(u)` in `ny-slip-op/2024`),
  which `pageKey` refuses, so the JS reader keys index text with `indexPage` (pagekey.js,
  `idx::parse_page`'s rule) and only citations and addresses with `pageKey` (#382). A header
  it can't read is an error in JS, never a volume of one part. Both readers share
  `crates/stare/tests/fixtures/idx-parts.json`.
- Readers trim, skip blank and `#` lines, skip (and report) malformed lines, and skip a
  source tag they don't know. Files are gzipped with mtime 0, so an unchanged volume is
  byte-identical across builds.

The manifest's `idx: 1` says a build has them; `reporters` then lists every source's
volumes, CourtListener-only ones included, while `volumes` and `entries` still count CAP's
folders. The site (`web/public/js/resolve.js`) and the CLI read `.idx.gz` when `idx` is 1
and fall back to `.bin`/`.multi` otherwise, or when a volume has no `.idx.gz`. A split
volume's other folder named directly (`a3d 138-2`) is read from its number's file, keeping
the lines that name that folder. A miss in a volume the index holds is a miss; it never
links out. The WASM exposes `parse_idx` and `lookup_idx`.

**A case file's page is the scan's** ([stare#377](https://github.com/codexpublicus/stare/issues/377)).
Never look a case up by the page in its file's name: another case can be officially there.
`0416-01` in njl/3 is 3 N.J.L. 850, and 3 N.J.L. 416 is `0009-02`. A case known by its file
(a ledger row, a `/d/` entry, an alias, the previous and next buttons) gets its page from its
line in the volume's index, the official page's line first. `web/public/js/pagecases.js` is the
one place that does this on the site (`casePlaces`; `resolveFile` in resolve.js opens the file,
`placeOfFile` in idx.js gives its address) and `idx::case_address` the one in Rust. At a page
with several cases (`numberedCases`) a case has the number its file name ends with unless an
earlier case there has it, and then the lowest one free: `0048-02`, `0050-01` and `0051-01` are
all officially 3 N.J.L. 456, as `456-02`, `456-01` and `456-03`; the page alone opens the first
line's. Checked on build v2026.11.05.3: each of its 6,920,598 CAP cases has an address of its
own that opens it. A case officially at a label that starts with a digit (`380z`, in 22 Mass.)
is given its scan's page as its address, though `#mass/22/380z` opens it too. The two readers share
`crates/stare/tests/fixtures/case-addresses.json`; add a line there when either changes.

A split volume's later index part can fail. `resolveFile` and `placeOfFile` then use the parts
that came (`readVolume`'s `lost` has the error), and a case none of them lists is a server that
can't be reached, never "not listed".

The reader keeps a permanent address (`/k/`, `/c/`, `/d/`) in the bar, and a bare `#...` link
there is that address with a place in it. Write a link to a case from the root
(`/#us/138/529-01`), here and in a self-hosted copy, which is always a site's root.

A labelled page (#154) is a page in every reader: `cai-cas 1 xxix`, `cal-app-4th 15 Supp. 1`
and a citation citare reads with a label (`1 Cai. Cas. xxix`) resolve in the CLI and on the
site, and `stare check` and the brief checker look them up. The site's hash carries the
label URI-encoded (`#cal-app-4th/15/supp.%201-01`), and `web/public/js/pagekey.js` keys
pages the way `idx::parse_page` and `index::page_key` do. An address can name a label that
starts with a digit as well (`#ny-slip-op/2024/35708(u)`, `#il-app-1st/2024/240673-u`):
`addressPage` reads it, in `parseHash`, a search card's route and the head script's copy. A
trailing `-<number>` is the case's number first, so a label that ends in one (`1851-67`, in
37 T.C.M.) is written with its case's number, `1851-67-01`; `1851-67` is page 1851. Citations
and the boxes still refuse such labels (`pageKey`, `citedPage`), where `1023-24` is a range.
`crates/stare/tests/fixtures/digit-labels.json` has real ones. Without `.idx.gz` a label is
read from the folder's `.multi`.

Every reporter's directory is citare's edition `slug` (citare#71, citare v0.6.0): CAP's
slug where CAP has the reporter, else one citare derives from the edition name
(`NY Slip Op` → `ny-slip-op`). Year-volume neutral citations share the CAP reporter's slug
at volumes CAP's can't reach (`2019-Ohio-1234` is `ohio/2019`, `2021 ND 123` is `nd/2021`).
`resolvable_citations`, the CLI and the site (`citedSlug` in `manifest.js`) look citations
up by it; with a data bundle older than v0.6.0, which has no slugs, by `harvard_slug`.
A reporter citare reads as a variation of an edition with another name (citare#86, v0.7.0:
`127 Ohio 545` is the Ohio State Reports, since the Ohio Reports end at volume 20) keeps
`reporter` as cited and gets that edition's slug, with the edition's name in
`corrected_reporter`. The site's link says "Read as 127 Ohio St. 545", and the miss notes,
the CLI's `stare check` and the CourtListener and Scholar links use the edition's name.
The index builder's `stare-admin --cl` files each CourtListener citation under the slugs of the editions citare
finds in its citation string, or of its reporter's edition name when citare can't read the
string (CourtListener writes `2019 T.C. Memo. 123`); a name citare splits between reporters
(`Hill`, `Ct. Cl.`) is filed under each of its slugs. The pipeline's manifest carries
citare's slugs too, from its copy of `data/edition-slugs.json` (the index builder's
`crates/stare-admin/tests/edition_slugs.rs` checks the copy against the citare its stare pin
brings); the build counts any that disagree as `slugs_differ`.
`crates/stare/tests/fixtures/cl-sample-build.json` is a sample build that the Rust and JS
tests resolve end to end.

### Parallel citations (#160, `crates/stare/src/parallel.rs`)

citare reads a run of citations as one decision (`128 Neb. 783, 260 N.W. 287`, the
detected citation's `parallel_of`); the index says what each member opens. After the
lookups, reconciliation applies the owner's D35 rulings: a member that misses (a volume
stare.pub doesn't hold, or a page CAP redacted in one it does) resolves through the run's
preferred printing when the members that resolve all open one case, labelled "Reported at
128 Neb. 783, inferred from the citing text" and never called verified; members that open
different cases are both shown, flagged "needs review", and kept apart in the list; and the
preferred printing is the official reporter's (`DetectedCitation::official`: a state's, or
the U.S. Reports) when stare.pub holds it. The rules are one function,
`stare::parallel::reconcile`, tested on `crates/stare/tests/fixtures/parallel-reconcile.json`:
`stare check` calls it directly, and the site's `checkCitations` through the WASM export
`reconcile_parallels` (#185). A member found at a page several cases start on is looked up
as every one of them (`stare::parallel::page_cases`, `pageCases` in `citations.js`), and
members are consistent when they share a case (#204): they open that one, which can be the
page's second (`#md/163/481-02`). A data alias (`via=cl:`) still wins: it resolves the member on
its own, with its own label. When nothing else settles which case at such a page a citation means (no alias
names one, and its run's printings, if any, share more than one; `Verdict::tied`), the citing
text's case name does (#212, D72 (2), `stare::byname::pick`): its telling words and year
against each case's names and decision date, the way the index builder matches CourtListener
clusters to shared pages, taking a case only when it is the one clear
match. When a run's printings share several cases, none of them fits the name, and exactly
one case on the official printing's whole page does (D90,
`stare::byname::pick_on_official_page`; the U.S. Reports for `State v. Gordon, ..., cert.
denied, 455 U.S. 989, 102 S. Ct. 1612, 71 L. Ed. 2d 848`, whose L. Ed. aliases leave out
Connecticut v. Gordon), every printing opens that case, a printing whose own page doesn't
list it without a `via`, and the note says "among the 12 cases on the official page, 455
U.S. 989; the cases its parallel citations share don't include it". The same goes for a
run whose printings share one case that clearly isn't the one the name names, having
telling words and none of the name's (D98 (1): CourtListener gives 143 L. Ed. 2d 111 to
Compagnie Euralair's cluster alone, so `State v. Shabazz, ..., 525 U.S. 1179, 119 S. Ct.
1116, 143 L. Ed. 2d 111` shares only Euralair); the note then ends "the case its parallel
citations share doesn't fit the name". A nameless citation in another's subsequent history (`Segreto v. Bristol, ..., cert.
denied, 261 Conn. 941`) takes the name it follows (`DetectedCitation::history_name`). The
names come from each case's JSON, read out of its volume's zip by range requests
(`stare::ziprange`; `web/public/js/casenames.js`), or a CourtListener record. The link says
"Matched by case name among the 3 cases on this page" ("... the 2 cases its parallel
citations share" when the run narrowed them), and so does `stare check`; case URLs don't
change. The JS tests load the built WASM (`web/tests/wasm-node.js`) for
these rules, so CI builds it before running them, and `mise run test-js` runs `build-wasm`
first.

### Cited cases (#159, #198, `crates/stare/src/cited.rs`)

The sidebar, /check and `stare check` list one entry per cited case and count the places
in the text that cite it. `stare::cited::group` gathers the citations that resolve to one
case (its printings, a reprint resolved through its partner, an alias, and the short forms
that refer to any of them), falls back to the citation's reporter, volume and page for one
that resolves to nothing, and keeps the members of a run flagged "needs review" apart. A
parallel run is one place, and each short form one more. A case cited in more than one
form lists each form with its own count of places (`entry_counts`; D72): a run counts once
for each of its printings, and a short form where it appears. On the site (`citedForms`),
full citations with the same text are one form, and the short forms fold into one "Also
cited as" line for each kind (D81): `Id.`, `supra`, and "a short cite" (`ShortCaseCitation`
and `ReferenceCitation`, such as `303 Conn. at 850`), each with its count of places (a
place two of its short forms share counts once) and their texts in its title. The CLI keeps a line for each
short form, since each has its own status and antecedent. `stare check` calls it directly,
and the site's `groupCitations` through the WASM export `group_citations`. The text's
citations carry the place as `data-cite-place`, and `citenav.js` steps through places,
highlighting a run's printings together; `~c=` still numbers every marked citation. The
summaries count cited cases ("2 cited cases found (2 resolvable), 1 statute").

### CourtListener records (`crates/stare/src/cl.rs`, `web/public/js/cl.js`)

Cases CAP doesn't hold come from CourtListener's bulk data
(`docs/plans/courtlistener-mirror.md`). A record is CAP's case JSON with a `source` block
(`name: "courtlistener"`, the export date, CourtListener's ids, docket number, status and
URL); `<hash>` is the first 16 hex digits of its SHA-256. The unified index's `cl` lines
point at them; the site and the CLI fetch the record and render it like a CAP case with a
source line, and no page scans or PDF. `cl.rs` and `sources.js` are the only places that
build record paths. Index v2026.10.22 is the first live build with them: 900,342 records
from CourtListener's 2026-09-30 export (863,228 in v2026.11.05.3; 1,322,719 from the
2026-12-31 export in v2027.01.01.1, live since 2027-01-02), at `data.stare.pub/cl/c/` (the exports under
`data.stare.pub/cl/exports/` are not served, 403, and nothing links them). The e2e tests that
need a fixed case serve a hand-made record (`crates/stare/tests/fixtures/cl-record.json`)
through routes. The site credits CourtListener on /about, /data, `llms.txt`, `openapi.json`,
the `/data` JSON-LD and the README (#206), with the record count and the export date from
`web/src/data/collection.json`'s `courtlistener` and the index version from its
`index_version`.

### The collection's figures (#92, #297: `web/src/data/collection.json`, `web/scripts/collection.mjs`)

Every page, the README, every social description, `llms.txt`'s summary, the `/data` JSON-LD
(`temporalCoverage` included) and the OG image state the collection's size and range from
`web/src/data/collection.json`, through `web/src/lib/collection.js`: "8.2 million decisions
from 1658 to 2026, from sources including the Caselaw Access Project and CourtListener" for
index v2027.01.01.1. The sources are named open-ended (#300), from `collection.json`'s
`sources` list and `SOURCE_NAMES` in `web/src/lib/collection-figures.js`, so the sentence
holds when a source is added; `stale-figures.test.js` fails on a block that gives the figure
with a closed list.
`npm --prefix web run build` runs `web/scripts/collection.mjs` first (the prebuild script),
which reads the live index build's `report.json` (CAP's cases, `totals.cases`, plus the
CourtListener records it published, `idx.cl_input.records`), `manifest.json` (CAP's indexed
volumes) and `search/facets.json` (the decision years over both sources, since the report
has no dates; years after the CourtListener export's are left out as typos and listed in
`years_ignored`), rewrites `collection.json` and `llms.txt`'s summary line, and renders
`og-image.svg` and, when the SVG changed, `og-image.png` in Playwright's Chromium (so
`build-web` installs it). It fails the build if any of that can't be read. CAP's own volume
count and its 1658 to 2020 range are `CAP_RELEASE` in `web/src/lib/collection-read.js`,
tied to the report's `build.cap_release` hash; text about CAP's finished scan uses them
(`capCasesLabel`, `cap.first_year`, `cap.last_year`), and nothing else does.

The same script reads the newest self-hosted copy's release into `web/src/data/release.json`
(#379; `web/src/lib/release-read.js`): `data.stare.pub/releases/latest.json`, then the
`release.json` it pins, checked against its SHA-256, for the release's name, its dates, the
tier 1 tar's size and the tiers published. `web/src/lib/release.js` words them: the download
size on the front page, /about and /self-host/, and "Not yet" for each larger tier until a
release has it (the build then warns that the prose about larger copies needs rereading). It
fails the build if either file can't be read. The larger tiers' disks are a plan, kept in
`LARGER_TIERS` there and checked against the kit README; `web/tests/release.test.js` fails on
a size typed in a page outside /about's technical notes. The README's current figures are
written between its `<!-- figures:... -->` markers (`web/src/lib/readme-figures.js`, #378).
CI's build rewrites only its own checkout, so the README and the snapshot move in git only
with a commit that takes what the script wrote. `typedFigures` there finds a count or the current index
version or export date typed outside the markers, and `collection.test.js` fails on one; a
measurement with its date on the line is history and passes. Counts in this file are dated
measurements; the current ones are in `collection.json`.

**`https://stare.pub/collection.json`** is the same figures for anyone to read (#378):
`src/pages/collection.json.js` writes it from `src/data/collection.json` through
`src/lib/collection-public.js`, `schemas/collection.v1.schema.json` documents it, and
`_headers` lets any origin read it. It is a build output like the pages, so it never disagrees
with them, and it moves when a release deploys. codexpublicus.org and others depend on it: a
new source or field keeps `format: 1`; renaming or removing one, or changing what it counts,
takes format 2. The self-hosted copy's figures aren't in it, since
`data.stare.pub/releases/latest.json` already has them, live.

The copies in git are a snapshot the JS tests run on without the network; `npm --prefix web
run collection` brings it up to date, and `build-site` warns when the live index has moved
past it. `web/tests/collection.test.js` fails on a count typed anywhere else and checks the
OG image and `llms.txt` against the data file; `web/tests/stale-figures.test.js` scans the
built site block by block (a paragraph, a list item, a meta description, a JSON-LD string, a
line of `llms.txt`) for CAP's count or 2020 as an end year outside a block that names CAP
and not CourtListener, and `build-web` runs both after the build. The landing's figure
carries the index build it was read from (`data-index-version`), and the smoke suite checks
the deployed pages against that build's own files (`readCollection({ version })`).

### Index builds and publishing

Index builds run from the index builder (`mise run index-build`, `mise run index-publish`,
run by the operator); its AGENTS.md has the steps. Each build is immutable
under `v/<version>/` with a CalVer data version (`vYYYY.MM.DD`, `.N` for a later one the
same day), and the root `manifest.json`'s `base` names the live one. Rolling back is
publishing an earlier version.

The first build with the unified index keeps `.bin`/`.multi` beside it for one release, and
the next drops them. Release the site and CLI that read `.idx.gz` before publishing a
build whose `reporters` lists CourtListener-only volumes: older readers would count those
as held and report "not indexed yet" instead of linking out.

### Storage Split

- **R2**: index, zips, tar.csvs, search index, DuckLake (~$1-8/month)
- **IPFS**: tars, volume PDFs (pinned from the local mirror, $0)

### Client-Side Rendering (WASM)

All rendering runs client-side. Server serves only static files.
- Citation parsing: eyeCite (Python) or Rust port
- Zip extraction, tar range access, ALTO XML parsing: WASM
- On-demand PDF generation: BentoPDF or printpdf WASM module
- Page views: the archival PDF through PDF.js with its text layer, and the raw scans (JPG + ALTO text overlay)

### The search boxes (#248: `web/public/js/searchbox.js`, `suggest.js`)

The landing's box and the top bar's citation editor are the same component. Both take a
citation as written (`32 Misc. 426`, read by citare), the slug form (`misc 32 426-01`,
`a2d/31/647`), or a reporter typed first by its abbreviation (`Misc. 32 426`), which only
the typeahead's reporter list reads (`citeFromQuery`). Clicking the top bar's citation
fills the editor with the case's citation as written, not the slug form; the landing's
box shows the same once a case opens. The box remembers the case it was filled with
(`prefill`, `keptTarget`), from the hash, so the unchanged text reopens that case even on
a page several cases start on; the sequence never goes in the text, and any edit drops it.

Each box is an ARIA combobox (`role="combobox"`, `aria-expanded`, `aria-controls`,
`aria-activedescendant` over a `role="listbox"` of options) with a polite live region
saying what it suggests. Arrow keys move, Enter takes the active suggestion (a reporter or
volume fills the box; a page opens its case), and Escape closes the list before it closes
the top bar's editor. Suggestions are worked out 120 ms after typing stops, and a result
for text that has since changed is dropped, so nothing blocks typing. `suggest.js` is pure
(unit tests in `web/tests/suggest.test.js`); `searchbox.js` does the DOM and the fetches.
What each stage suggests, and fetches the first time:

- **Reporter**, while letters are typed: `/reporters.json` (about 75 KB compressed) and
  the index manifest (about 40 KB; a case page already has it). A reporter matches by its
  names, its variations and its slug, ignoring case, spaces and periods (`misc`, `Misc`),
  then by its editions' full names word by word (`N.Y. Misc.` finds New York
  Miscellaneous Reports). Reporters the index holds volumes of come first, then exact
  matches before prefixes before word matches, then the most volumes in the live
  manifest. Each shows its abbreviation, full name, years and volume count.
  reporters.json has no jurisdiction, so the suggestions don't show one yet.
- **Volume**, after a volume number: nothing more is fetched. Whether the manifest holds
  it (`holdsVolume`), a volume of parallel citations only (`aliases`), or, when it holds
  neither, the four held volumes nearest it; a volume CAP published without scans
  (`scans.js`) is marked "no page scans".
- **Page**, after page digits: the volume's `.idx.gz` (0.4 to 5 KB, in the cache's `bins`
  store; a split volume's later part when the digits fall in it), parsed by the WASM's
  `parse_idx`, gives the pages starting with those digits, or the pages either side of a
  page no case starts on (a pin cite). A page's cases are the resolver's (`casesAt`): CAP's
  own, one per sequence, else the alias, else CourtListener's records. The pages show at
  once, and the cases' names follow from the volume zip's `metadata/CasesMetadata.json`,
  read by range requests (`casenames.js`, `volumeCaseNames`: the zip's 64 KB tail, then
  that one entry, 70 to 380 KB per volume in the ten volumes measured on #248), kept in
  the cache's `multi` store as `names/<slug>/<folder>`, and aborted when the typing moves
  to another volume. The index lines carry no names; a names column added to the index
  files by the index builder would cost 0.2 to 8 KB more per volume compressed (the index
  files grow about threefold) and would replace the range read.

### One box, one button (D163, #296: `web/public/js/boxroute.js`)

The landing's box, the top bar's editor and the search page's box each take a citation or
words to search for, with one button that routes the text itself: a citation opens in the
reader, anything else goes to the search page. The button holds both labels, "Open citation"
and "Search", in one grid cell with the other `visibility: hidden` (`.route-btn`,
`data-goes`), so it is always the longer label's width and a change moves nothing; the hidden
label is out of its accessible name. The top bar's button (`#topbar-go`) shows only while the
editor is open, and keeps the editor open when clicked or tabbed to.

`routeOf` decides as the text is typed, with a few regular expressions and no parser
(`citationIn`): a whole box that is a citation (`347 U.S. 483`, `31 A.2d 647, 650 (1943)`,
a labelled page such as `1 Cai. Cas. xxix`), the slug form (`a2d 31 647-01`), a reporter typed
first (`Misc. 32 426`), a dashed neutral citation (`2019-Ohio-1234`), or a citation inside
longer text whose reporter is abbreviated with periods or in capitals (`Brown v. Board of
Education, 347 U.S. 483 (1954)`; `the 5 Justices in 1954` stays words). Statutes and
regulations (`42 U.S.C. 1983`, `5 USC 552`) are words. Text it reads as words goes straight
to the search, with neither the typeahead nor the parser's WASM loaded for it; text it reads
as a citation waits for the parser on submit (`routeBox` in main.js: the case the box was
filled with, else `parseInput`, else the typeahead's reporter list), and a citation the
parser can't read goes to the search after all. On the search page the parser
(`resolve.js`, `pagekey.js` and the WASM) loads only then, too; the landing still preloads
the WASM at idle, as before. Apply in the search page's filters always searches.

A screen reader hears the route only when it changes and typing has paused for 700 ms
(`ANNOUNCE_AFTER_MS`), in a polite live region of its own per box (`#landing-route-status`,
`#topbar-route-status`, `#search-route-status`): "Enter opens the citation" or "Enter
searches", never on each keystroke and never for text put in the box from script (a case's
citation, a suggestion taken).

Each result offers the other way. A case a box opened from typed text says "Opened “31 A.2d
647” as a citation." over the text, with a link, "Search for this text instead", to
`/search/?q=<the text>` (`routeNoteHtml`); a case opened from a link, a suggestion or the
arrows has none. A search for text `citationIn` reads as a citation asks "Did you mean 347
U.S. 483?" (the citation it found, so a case name before it is left out), which opens it in
the reader; the parser loads only when that's clicked. The text crosses between the two pages
in sessionStorage, never the URL, so a shared link carries neither: `handOff` before the
search page sends a citation to the reader, read once by the reader for that hash
(`takeHandOff`), and `markNotCitation` when the parser turned text down, so its search doesn't
ask "Did you mean" about it. `web/tests/boxroute.test.js` covers the expressions, the label and
its announcements, and the hand-off; `web/e2e/onebox.spec.js` covers each route from each box,
both switch-back links, that the search page loads no WASM until a citation is submitted, the
announcements, and that neither box nor button moves when the label changes, at 390 and 1366
px.

### The search page (D155 (6): `web/src/pages/search.astro`, `web/public/js/searchpage.js`)

`/search/?q=...&jurisdiction=...&court=...&from=...&to=...&page=...` searches the full-text
tree the index builder builds under an index build, `idx.stare.pub/v/<version>/search/`
(the index builder's search-index spec; D143, D155). It is a real page, not a hash route,
and runs in place: a new query or page changes the URL with `pushState`, and Back and
Forward run the URL they land on. Its box routes like the landing's and the top bar's (D163,
above): words search here, a citation opens in the reader.

The ranking is the index builder's reference client and nobody else's. Each copy of its
`search.mjs` reads one search format, so the site carries one per format a published tree
is in: `web/src/vendor/stare-search/` holds `search.mjs` and `tokenize.mjs` for format 3
(index builder commit 6098a43), and `web/src/vendor/stare-search-format2/` the same two
files for format 2 (d419b9e), which the tree for v2026.10.26.2 is in; the live v2026.11.05.3
tree is format 3.
`web/src/vendor/roaringbuckets-client/` holds the RoaringBuckets JS client (v0.3.0 plus a
fix that aborts a ranged read answered with the whole file), which both read the tree with. All
are byte for byte at the commits `web/src/vendor/search-client.json` pins with each file's
SHA-256 and, for a stare-search copy, the `format_version` it reads. The
`stare-search-client` hook in `astro.config.mjs` (`src/lib/searchvendor.js`) bundles each
format's copy with the roaringbuckets client into its own module at
`/vendor/stare-search-<client commit>-rb<RoaringBuckets client commit>/search.js`
(`SEARCH_CLIENT_DIRS` and `searchClientUrl` in `public/js/searchclient-path.js`), which
`_headers` serves immutable, and fails the build if a copy differs from its pin. The page
reads the tree's `manifest.json`, then loads the client its
`metadata.search.format_version` names; a format with no client says "This search index is
in a format this page doesn't read". So the site can ship before a format-3 tree is
published, and the tree can be published without a site release.
`web/tests/searchclient.test.js` checks the pins and runs each copy on a fixture tree of its
format (`web/tests/fixtures/search-tree/` and `search-tree-format3/`, built from
the index builder's made-up corpus) against what the index builder's own client returned at
that commit, ranking and scores included, and checks each client refuses the other's tree;
`web/e2e/search.spec.js` runs the bundles on the same queries in the browser, and the page
on both trees. Moving a pin means copying the files in again, updating the hashes, the
directory name and the expected results (`web/tests/fixtures/README.md`); once no published
tree is in format 2, its directory, pin and fixture go.

Format 3 ranks by citation counts (the index builder's search-index spec, "Citation
counts"): a decision's count is the larger of CAP's `cites_to` count and its
CourtListener cluster's `citation_count`. Text postings carry a 2-bit prior class
(`scoring.prior_bits`), case-name keys `t#n<P>` a finer one in one hex digit (16 classes),
a stop name has a `t#s` key, and within a score bucket the most cited decision comes first.
The client's party-name rule: when a case's name has every token of the query, every token
counts at the top text level and the name's prior counts in full, so among cases with the
same name the citation count decides (`chevron` puts Chevron U.S.A. v. Natural Resources
Defense Council first). The cards, facets and segments are as in format 2, so the page reads
them the same way.

The page adds nothing to the client. A year range is the client's own `year_from` and
`year_to` filter (the union of the years' `year` keys, or of the court's `court_year` keys
with a court); the page closes an open range at the first or last year facets.json lists
(within the court's own years, with a court), so the client reads only those years' keys. A
single year is the format's own key, and a range over every year is no filter.

What it fetches, and when:

- Nothing until there is a query or the filters are opened; the page's own modules are
  `searchpage.js`, `searchquery.js`, `boxroute.js` and `searchclient-path.js` (about 15 KB
  gzipped, 7 KB more than before #295's pass).
- A query that reads like a citation (`347 U.S. 483`, `a2d 31 647`) asks "Did you mean"
  it, and the box's button reads "Open citation" for it; `resolve.js` and the parser's WASM
  load only when one of them is used.
- Then, once a page: the index manifest (`loadManifest`, for `base`; `PUBLIC_SEARCH_TREE` at
  build time pins a tree instead, for the dev server and local measurements), then the
  tree's `manifest.json`, then the search client for its format (13.5 KB gzipped for format
  2's, 13.7 KB for format 3's). The client waits for the manifest, since the manifest names
  the format, which adds the client's one round trip to a first query, and nothing once the
  client is cached (immutable). A tree that answers 404 or 403 says "Search isn't available for this
  index yet", a note, not an error; a client a content blocker refuses says so. Neither
  breaks the boot guard, which watches `#search-status`.
- Each query: what the client reads (the words' term shards, a facet's shard, the low
  tiers when the top tiers can't fill a page, and the page's 20 cards). Search format 2
  stores the cards and the low tiers as 32 MiB segments (`cards/<n>.bin`, `low/<n>.bin`),
  so Cloudflare caches them and answers a range of a cold one with the range; the client
  sends one multi-range request per segment a read touches, in parallel. A query's ranking
  is kept, so another page of it reads only its cards.
- `facets.json` (62 KB gzipped for v2026.10.26.2) and the panel's module
  (`searchfilters.js`, 2.3 KB gzipped) only when the filters open, after any query under
  way; `facets.json` alone on the query path for a year range, to know which years exist.
  The panel shows each jurisdiction's and court's decisions from it, narrows the court
  list as a box is typed into, and draws the year range as a chart of decisions a year
  with two sliders over it. The sliders are a pointer convenience out of the tab order;
  the From and To boxes hold the form's values. Filters apply with Apply or Search, so
  choosing three of them costs one query, not three. On a phone the panel stays shut even
  with filters in the URL; the chips under it show them, and each removes its filter.

Measured on 2026-11-02 on the PR preview against idx.stare.pub's format-2 tree for
v2026.10.26.2 (7.8M decisions), Chromium with its cache off, the tree's own requests and
their bytes over the wire: one word (`negligence`) 3 requests and 309 KB, `chevron` 10 and
312 KB, two words (`chevron deference`) 5 and 343 KB, `palsgraf railroad` 18 and 1,036 KB
(695 KB of the low tiers, in one segment), a name (`miranda arizona`) 10 and 682 KB, a word
with a court and one year 6 and 546 KB (facets.json's 70 KB included), with a court and a
ten-year range 6 and 547 KB, with a ten-year range and no court 9 and 414 KB, a three-word
phrase (`proximate cause foreseeability`) 18 and 366 KB. The tree's manifest is 269 to
272 KB of each: Cloudflare sends it as zstd, 37 KB more than the 232 KB gzip of the same
704 KB. The next page was 1 to 14 requests of 2.1 to 9.4 KB in all. No ranged read came
back as a whole-file 200. Add the index manifest (about 40 KB on a first visit, fetched
by both `dataversion.js` and `manifest.js` when the cache is off) and the client module
(15 KB).

The bytes are format 1's but for the manifest's encoding (format 1, served locally with
gzip: 3 and 271 KB for `negligence`, 5 and 993 KB for `palsgraf railroad`); the requests
went up, since a page's 20 cards fall in
up to 20 cards segments and each is its own request. The owner accepted that for now
(D162); an open index-builder issue tracks numbering decisions so a query's top cards share segments.

Format 3, measured on 2026-11-02 against an unpublished format-3 tree of v2026.10.26.2 served
locally by the index builder's client test server (manifest gzip-compressed), beside format 2
from idx.stare.pub through the main preview, same Chromium setup, first query, the tree's
requests and bytes with the manifest left out (format 2's is 269 KB as zstd from
Cloudflare, format 3's 226 KB as gzip from the local server; gzip -6 of each is 232 KB and
225 KB): `negligence` 2 requests and 38.8 KB in format 2, 7 and 38.4 KB in format 3;
`chevron` 9 and 41.4 KB, 12 and 34.2 KB; `miranda arizona` 9 and 410.6 KB, 9 and 401.8 KB;
`palsgraf railroad` 17 and 765.4 KB, 18 and 764.6 KB. The bytes are the same; the requests
go up where the most cited first scatters a page's 20 cards over more cards segments
(`negligence`'s fall in 6 segments, against 1), which that index-builder issue would fix. The
first results change: `chevron` gave Chevron U.S.A., Inc. v. Workers' Compensation Appeals
Board first and gives Chevron U.S.A. Inc. v. Natural Resources Defense Council; `miranda
arizona` gave In re a Member of the State Bar of Arizona, Miranda and gives Miranda v.
Arizona.

While a query runs, the previous results stay on screen, dimmed; a first query fills the
list with 20 skeleton cards instead and says it is loading the search index. A thin bar
moves (by transform) along the top of the list. A new query aborts the reads of the one it
replaces: the session's fetch (`queryFetch`) carries the running query's signal, and a
query that fails only because a superseded one's shared shard load was aborted runs once
more (the client drops a failed load from its cache). A query still running after 8 s, or
one that fails, says so in the status line with a Try again button.

Snippets (D171, #313): once a page of results is on screen, `snippets.js` loads and gives
each card, as it comes within 200px of the viewport, a two-line passage of the decision's
own text around the query's words, marked as the tokenizer folds them (`foldedWords`). A
CAP case is read by its index line's zip span, one Range request, with the index parsed in
JS (`idxEntriesJs`), so the WASM never loads; a CourtListener card fetches its record whole,
as the reader does; a line without a span, or a volume the manifest doesn't list, gets no
snippet and no request. At most six at once, cached like the reader's reads, aborted by a
new query. The line's height is kept from the first render (the skeleton cards have it
too), so a snippet arriving, or never arriving, moves nothing. `search.spec.js` serves
made-up texts behind the fixture tree's cards (`web/tests/fixtures/snippettexts.js`).

The status line says the count plainly ("137 matches, page 1 of 7", "Top 4,352 matches"
when the count is the best of what the tiers read for a word past the term index's 4,352
postings) and isn't a live region; `#search-live` announces once per result set. The
note under the count (all but one word, the best matches rather than every one, common
words left out) sits inside the results' box, so it arriving with them moves nothing that
was there. The query's words are marked in the case names (`nameSegments`, folding as the
tokenizer does; `searchquery.test.js` checks it against the vendored tokenizer). The form
is `role="search"` and works as a plain GET without the module; the pagination is a `nav`
with `aria-current`, a page change moves focus to the results' heading, and Back and
Forward return to where the page was scrolled (`history.scrollRestoration` is manual; each
entry's state keeps its `scrollY`). The page is at least the window's height, so results
arriving move nothing on screen; `search.spec.js` keeps a query's layout shifts under 0.05
at phone and laptop sizes, with and without filters and a note.

### The browser cache (#269: `web/public/js/cache.js`)

Index files, case zips, the case entries read by zip span and CourtListener records are cached in IndexedDB (`stare-cache`,
version 3), or in memory where it can't be used. The page opens one connection and closes
it on `versionchange`, so another tab's upgrade isn't blocked; an open that fails, is
blocked or doesn't answer within `limits.openTimeoutMs` (3 s) falls back to memory for the
page. Every read and write settles, whether its transaction completes, errors or aborts,
and a failed write is a miss, so a case still opens from the network. The zips (and
records) are kept to `limits.zipBytes` (200 MB; 64 MB in memory), the least recently used
going first, with each one's size, last use and ETag in the `zipmeta` store; a write the
quota refuses (`QuotaExceededError`, which aborts the transaction) frees at least half of
them by size and tries once more. A cached CAP zip is checked once a page with a HEAD
request after it's used, and dropped when data.stare.pub's ETag has changed, so a
corrected zip is fetched on the next open. Two fetches of one file at once share one
request. `web/tests/cache.test.js` covers it with a fake IndexedDB, and
`web/e2e/zipcache.spec.js` opens a case under a 64 KB quota and with an IndexedDB that
never answers.

### A script that fails to load (#265)

v2026.10.26.5 shipped `js/pageview.js`, which EasyPrivacy blocks (`/pageview.js`), and with
uBlock Origin on, every case link stayed on "Loading...": main.js runs only once every
module it imports statically has loaded, and nothing reported the failure. Three things
keep that from happening again:

- **The boot guard** (`web/src/lib/bootguard.js`), inlined into a classic script in the
  `<head>` of `/`, `/check` and `/data`, after #241's caseroute script. It listens, capturing,
  for an `error` event on one of the site's own `<script>` elements, inline or from the
  page's origin (the browser fires it at the module script whose graph failed to load;
  another host's script, such as Cloudflare Web Analytics' beacon, which EasyPrivacy
  blocks, doesn't count) and for an uncaught error from the site's own origin, and
  waits 10 seconds (`BOOT_TIMEOUT_MS`) for `stareBoot.ready()`, which main.js calls as its
  last statement and the pages' inline modules call once wired. On the first of those
  before `ready()`, it replaces "Loading..." (the status line on a case route, else
  `#landing-status`; `#check-status`; `#data-root`) with a message that the page didn't
  start, a content blocker is the likely cause, and a link that reloads the page. A late
  `ready()` takes the message down. It is inline so that it can't itself be blocked or
  404; the site sends no Content-Security-Policy, and if one is added each inline script
  (theme, caseroute, boot guard) needs its `'sha256-...'` in `script-src`, computed from
  the built HTML since the guard's text is generated.
- **Only the reader's own modules are static.** main.js's static graph is 24 modules
  (`web/tests/boot-graph.test.js` keeps it so). The page views (`pdfviewer.js`,
  `scanviewer.js`, `pageshell.js`, `pagezoom.js`, `pdfpages.js`, `pdfjs-path.js`,
  `selectionpaint.js`) are imported when a page-view tab first opens; one that fails shows
  "The Archival PDF view couldn't load" (or Raw Scans) with a reload link in that view, and
  the Reader keeps working. The typeahead (`searchbox.js`, `suggest.js`, `casenames.js`) is
  imported when a search box is first focused (`lazySearchBox` in main.js); without it the
  boxes still take a citation, through the parser alone. The top bar's editor listens for
  keys on `#topbar`, not the input, so the typeahead, attached later, still takes Enter and
  Escape first. That moved about 94 KB (34 KB gzipped) off the reader's first load.
- **Every served URL is checked against the filter lists**
  (`web/checks/blocked-urls.test.js`, `mise run check-blockers`, run in CI after the Astro
  build): each file in `web/dist` with the request types a browser makes for it, and the
  index and data hosts' path patterns for every reporter in `reporters.json`, through
  Ghostery's matcher (`@ghostery/adblocker`) against EasyList, EasyPrivacy, uBO's filters,
  privacy, badware, quick-fixes and unbreak, Peter Lowe's, AdGuard Base and Tracking
  Protection, and Fanboy's annoyances. The lists are fetched at most daily
  (`web/checks/filterlists.js`; `~/.cache/stare/filterlists` locally, actions/cache in CI)
  rather than vendored, since they change daily and total about 25 MB; with a list's hosts
  down, a copy up to two weeks old is used. A list adding a rule that matches a file fails
  every build until the file is renamed, which is the point.
  `web/tests/script-names.test.js` still keeps names that read like analytics or ads out
  of `public/js`, and new files should avoid such words (pageview, analytics, track,
  beacon, pixel, stats, ads) anyway.

`web/e2e/resilience.spec.js` blocks modules the way a blocker does (ERR_BLOCKED_BY_CLIENT):
a page view's, where the Reader must still work and the view show its message; the
typeahead's; one main.js imports statically, where the guard's message must appear within
3 seconds; one held unanswered, where the timer's appears at 10 seconds; and Cloudflare Web
Analytics' beacon, put into each page's HTML at the end of `<body>` (where Cloudflare's
automatic injection puts it) and in `<head>`, where the guard's message must never show.

### A fetch that fails (#254, #271)

A failure leaves the part of the page it broke saying so, plainly, with a Retry where trying
again makes sense, and the rest working. `ui.js`'s `showNotice(host, message, { retry })` puts
a line over the bottom of a positioned host (`#case-notice` in the reader's `.main-body`; each
page view's own, through pageshell.js's `notice()`), absolutely placed so it moves nothing,
`role="status"` so it's announced, with Retry and Dismiss; `reportError(host, where, err,
opts)` logs it with `console.error` first. Where each failure goes:

- **Showing a case.** `doResolve` and `doResolveDecision` catch `showResolved`'s promise, and
  the multi-case notice's links catch `switchCase`: "This case couldn't be shown (reason)" over
  the reader, with a Retry that loads it again. `openPageView` catches everything it starts and
  says "The Raw Scans view couldn't open this case's pages (reason). The Reader still works."
  in the view with a Retry, so nothing that opens a view (the tabs, the hash, a `~v=` link)
  needs a catch of its own.
- **The page markers** of a case read by its span: "The page numbers and footnotes couldn't be
  loaded (reason). The text is complete." with a Retry. A case whose zip has no HTML for it
  only logs (`console.info`), as does one read from a whole zip.
- **The citation check.** The cited-cases section says why it stopped, that the text is
  complete, and offers Retry, which runs the check again in place.
- **The manifest.** An unreachable one is no longer kept for the session (`loadManifest`):
  calls already waiting share it, and the next call fetches again.
- **The typeahead.** A reporter list or volume index that can't be fetched shows "Suggestions
  aren't available right now" in the list, saying a full citation still opens; the next
  keystroke tries again.
- **Case names** that can't be read for a page several cases start on leave the citation on
  the page's first case and say so in its title and sidebar note (`namesUnread`,
  `byNameLabel`); **a hover preview** that fails says "Couldn't load the preview" and is
  tried again on the next hover. The page views' fallbacks for page labels and page orders
  log with `console.info`.

`web/e2e/failures.spec.js` makes each fail and then work: the ALTO, the manifest, the
typeahead's reporter list, the zip a page view fetches, the page markers' range reads (and
checks the reader doesn't move when the notice shows) and a preview.

### Opening a case (#260, #262)

A case link starts what it needs with the HTML. `caseRouteScript` (`web/src/lib/caseroute.js`),
inlined in the `<head>` of `/`, marks the case route and adds preconnects to idx.stare.pub and
data.stare.pub and preloads for the WASM module, its glue, `stare_wasm_bg.json` and citare's
data bundle. The build writes their hashed names in at `WASM_PRELOADS_MARK` (`casePreloads` in
`web/src/lib/assetcache.js`) and fails if the mark is gone. The preloads use the loader's own
request modes (`fetch()` with its default credentials, `import()` for the glue), so each file is
fetched once; a mismatch fetches twice and logs a console warning. The landing adds none of
them and still loads the WASM late, at low priority.

`resolve()` (`web/public/js/resolve.js`) awaits the WASM only where it's used: the manifest
and the volume's `.idx.gz` are fetched straight away, and `idxZipHint` (`idx.js`) reads the
index file in JS to guess the case's zip and start it, while the WASM's `lookup_idx` still
decides what's shown. The text itself still waits for the WASM (`parse_case_json`, or `extract_case` from a
whole zip), so on slow
4G the WASM's download is most of the wait on a first visit; rendering a CAP case's text
without it is the next step.

When the case's line has a zip span (D180, #313), the reader doesn't fetch the zip at all:
`idxZipHint` hands the span over before the WASM is in, and `zipspan.js` fetches
`bytes=<offset>-<offset+length-1>` from data.stare.pub (an explicit range is
CORS-safelisted, so no preflight) and inflates it with `DecompressionStream('deflate-raw')`.
`readBySpan` in resolve.js parses it with `parse_case_json`, and the previous and next
buttons come from the volume's index lines (`volumeCaseFiles`, every part of a split
volume). The result has no `zipData` but `zip` (`spanZip`), which reads the rest by range
when it's wanted: the case's `html/<case>.html` for the page markers and footnotes after the
text shows (the directory from the zip's tail, an explicit range from the size the span's
`Content-Range` gave, then the entry; the reader draws the text again with them and then
goes to a pin cite's page), another case of the page by its own span, and the page orders
from `metadata/CasesMetadata.json` (`volumePageOrders`, cached per volume) for the sidebar's
PDF link only once the link is pointed at, focused or touched. The page views fetch the
whole zip, as before, when one opens. The span's bytes and the HTML are cached in the
`zips` store under `<base>span/<slug>/<folder>.zip@<span>`, so a build that reads a
corrected zip, and writes new spans, never meets a stale entry. A line without a span, a
span that isn't answered with exactly its bytes, or one that doesn't inflate falls back to
the whole zip quietly; a 200 with the whole zip is read as that zip. Measured on 2026-11-10 on the PR preview
([stare#318](https://github.com/codexpublicus/stare/pull/318)) against the main preview,
ten cases in ten volumes opened one after another, Chromium with its cache off: the zips
cost 10 requests and 14,763 KB before and 32 requests and 1,156 KB after (151 KB of it the
ten case JSONs, the rest the directories and HTML for the page markers); the text of a case
after the first showed in a median 0.19 to 0.28 s against 0.20 s on a fast connection, and
1.2 s against 8.8 s on DevTools' Slow 4G, where the first case's text took 7.8 s against
22.6 s. Opened again, nothing is fetched for a case's zip, where before each cost a HEAD.
`web/e2e/zipspan.spec.js` covers the path and its fallbacks on the live index.

A citation's hover preview (#263) reads the cited case the same way, through `casePreview`
(resolve.js): the case is found from the volume's index as resolve() finds it
(`pickEntries`, `locateCases` for a build without the unified index), usually
from the `.idx.gz` the citation pass has already read, and its JSON comes from spanZip's
`caseData`, the code the reader uses for another case of a page: the line's span, else the
entry out of the zip by range (casenames.js's `zipFileText`). A preview never fetches the
whole zip, and doesn't take over the one-at-a-time span or zip the case being opened uses.
The span's bytes go into the cache under the span's key, so opening the case afterwards
fetches nothing for its text. Previews are kept for the page, and a failure isn't, so the
next hover tries again. Measured on 2026-11-13 on a2d/142/148-01, hovering the four
citations #263 measured (va/164, pa-super/65, iowa/219, sc/189) with Chromium's cache off:
with spans, 4 requests and 30.8 KB, the same as main since #318; with the index's spans
taken out, as a build without them has, main fetched the four whole zips (4 requests,
5,845 KB) and this reads them by range (8 GETs and 4 CORS preflights for the suffix ranges,
295 KB).

The case view is one flex column the height of the window (`#resolved`, `100dvh`): the top
bar, then the reader and sidebar in what's left. The loading line and the WASM bar sit over
the top of the reader (`.load-status`), the bar shows only after 500 ms (`SHOW_AFTER_MS` in
`wasmbar.js`), the page-view tabs stay hidden until the case says it has scans, the top bar's
arrows keep to the right whatever the citation's width, and the cited cases are the sidebar's
last section, so their list arriving moves nothing below it. `web/e2e/caseload.spec.js`
keeps a case load's layout shifts under 0.05 at phone, laptop and large sizes, with the WASM
held so the loading line and the bar both show, and checks that the index file and the zip
are requested while the WASM is held.

Each case load (a search, prev/next, a hash change) is a generation (`generations()` in
`web/public/js/generation.js`, #267): `doResolve` starts one, which ends the one before it,
and the load's steps check `current()` before they set the hash, the status line, the case
shown or the cited-cases navigation, so a case that arrives late is dropped. The citation
pass takes the load's `AbortSignal` (`processCitations`) and starts no lookup once it
aborts. Back to the landing ends the load under way and clears `#landing-status` (#282).
Switching between the cases on one page renders from the zip in memory and marks the hash
as its own, so it doesn't resolve the page again (#268). `web/e2e/caseswitch.spec.js`
covers the three.

### Permanent case addresses (#283, D147: `wrangler.jsonc`, `worker/index.js`, `web/public/js/caseaddress.js`)

A decision's permanent address is `/k/<key>/`, its CRK key (D99, D121), and
`/c/<jurisdiction>/<slug>/<volume>/<page>/` is a citation lookup (D97, D89), with
`/<n>/` after the page for the nth case on a page several share (D59). Neither is a file.
`wrangler.jsonc` sets `not_found_handling: "single-page-application"`: a browser
navigation (`Sec-Fetch-Mode: navigate`) to a path no file matches gets `index.html`, the
reader, without running any Worker code. Every other request no file matches (a crawler,
a script, a fetch for a missing file) runs `worker/index.js`, which answers 404, as such a
request got before; with no Worker script, Cloudflare would serve the reader with a 200 to
those too. Real files always win: the Worker never runs for a path a file matches, and
`assets.run_worker_first` must stay unset (`web/tests/routing.test.js` checks the contract
of D146: one fallback, no `_redirects` or `_routes.json`).

The reader reads the path (`parseCasePath`). A key resolves from the minted-key ledger on
data.stare.pub: `latest.json` (fetched once a page), then the key's shard,
`courts[court][fnv1a32(stem) % courts[court].length]`, kept in the browser cache's `bins`
store since shards are immutable. A replaced key's row names its `current` key, and the
address moves to it (`history.replaceState`); a key with no row says stare.pub has no case
with it (held and refused decisions have no key); a provisional key shows `#key-notice`.
The decision row's `cap:` sources are the printings: the one a `rpt.<volume>-<slug>-<page>`
segment names, else the first outside the West regional reporters (`REGIONAL`; the ledger
doesn't mark the official printing), else the first. The source names a file, and the reader
opens that file (`resolveFile`) at its official page or says the index doesn't list it; it
never opens another case. The key's segment has the official page, so a printing is matched to it
by volume, and by page only between two in one volume. A `/c/` address resolves like a typed
citation through the per-volume index; its jurisdiction is corrected to the reporter's
(`pdfJurisdiction`), since the index has no jurisdiction level yet.

While the case an address opened is shown, the address stays the path, with the case hash
after it only for a place in the case (`~c=3`, `~v=pdf&p=3`, `@1023`), with the case's
official page in it (`#njl/3/850-01~c=3`; its scan's page works too when no other case is
there); another case leaves
it for `/#<case>`, and Back returns to it (`setRoute`, `replaceHash` in `router.js`). The
hash links (`#a2d/31/647-01`) work as before. The page's canonical link is the address
while it's shown; a `/c/` address has no `/k/` canonical yet, since nothing maps a case
file to its key without its shard. Any other path the fallback serves the reader for, and
an address that names nothing, shows the landing with an error and adds
`<meta name="robots" content="noindex">`. `web/e2e/addresses.spec.js` covers it with the
ledger served from `web/tests/fixtures/crk/`.

`/d/<id>/` (`web/public/js/decisionroute.js`) is a decision's short id from the same ledger
(D121): seven Crockford base32 characters, six digits and a Luhn mod 32 check, read in
capitals or with `i`, `l`, `o` for `1`, `1`, `0` and moved to the canonical form. It opens the
CourtListener records no citation reaches, which have no index line to follow. Each index
build has a decision-route table beside its files, `<base>d/<c>.json.gz` on idx.stare.pub
(the index builder writes it), 32 shards by the id's sixth character. A shard's `records` map
a CourtListener-only decision's id to the records it opens (`{ cluster, hash }`, the record at
`cl/c/<cluster>/<hash>.json.gz`); its `cap` map the id of a decision with CAP printings, which
the ledger joined such a record to, to those printings and its key. D208 (2026-11-10): the
ledger ruled them one decision, so that address opens the CAP printing (`pickPrinting`, as for
`/k/`), keeps the case hash like a `/k/` address, and has the key's `/k/` address as its
canonical; search gives those records no card. The CAP case lists the joined record under
"Other printings and sources" (below), linked to CourtListener, since no address of stare.pub's
opens it.
So a lookup is the index manifest the reader already reads and one shard of about 2 KB,
cached in `bins` with the index files and pruned with them. An id that opens several records
lists them like the records on one page; a record has no page, so the address carries no case
hash and the arrows are off. An id the table doesn't have, or a build with no table (its shard
answers 404), says stare.pub has no record for it. The search tree's cards for these records
route `d/<id>`, which `caseHref` links to `/d/<id>/`. `web/e2e/addresses.spec.js` covers
it with the shard and the record served from fixtures.

### Other printings and sources (#320: `web/public/js/altsources.js`)

The case sidebar lists, under the case's citations, the decision's other printings and its
CourtListener records, from data the reader already reads:

- the case JSON's citations, each looked up in its volume's index like a typed citation,
  leaving out a CAP case's `official` citation (the volume CAP scanned it in; br/358/0846-01's
  reads "358 F. App'x 846", another case), the printing shown, and a citation that opens it;
- the index's aliases at the case's own page to a case in another volume (`via=cl:<cluster>`),
  on a page one CAP case starts on: that case is another printing and the cluster a record,
  both labelled "Listed through CourtListener's citation metadata" until something else names
  them (`551 Pa. 552` and `711 A.2d 1003`, cluster 2162554);
- the ledger's decision row, for a case opened from `/k/<key>/` or a `/d/<id>/` with CAP
  printings (the table's `cap` entry, with its `clusters`): its `cap:` and `cl-cluster:`
  sources and those of decisions merged into it (`resolveInShard`'s `merged`). It still applies
  after a link to one of the decision's other printings. A case opened by its hash has no row,
  since nothing published maps a case file to its key, so the A.2d printing of the example lists
  nothing that way.

Rows are deduplicated (a printing by its case file, a record by its cluster) and kept in the
order found, the citations first; the ledger doesn't mark the official printing, so none is
called official. A printing known by its file (the ledger's, an alias's) links to its official
page, read from its volume's index (`placeOfFile`); one the index doesn't list, or whose index
can't be read, has no link. A printing links to its case hash, a page several cases start on to the page
unless the ledger or an alias names one of them, a citation that opens a CourtListener record to
that citation, and a cluster with no such citation to `courtlistener.com/opinion/<cluster>/`. A
citation stare.pub doesn't hold or can't read is listed without a link; one whose lookup failed
says "Not checked", and a failed lookup of the case's own page says so in the section.

The section is filled after the case is shown (a frame and a task later) and costs nothing
more on the case's load: its lookups read index files from the cache's `bins` store, and a
citation in a volume not yet read costs that volume's `.idx.gz`, 0.4 to 5 KB (4.7 KB for
a2d/711). `resolveEntries` hands the page's entries on as `pageEntries`, so the aliases need no
second lookup. Room for the rows is held before the sidebar is painted (`--alt-rows`, one
20 px line each, estimated from the citations, the aliases and the ledger row), so the list
arriving moves nothing below it; a case with nothing to look up has no section.
`web/tests/altsources.test.js` covers the rules and `web/e2e/altsources.spec.js` the sidebar,
with the two volumes' index files and the ledger row served from fixtures.

### WASM module size (#73)

`web/public/wasm/stare_wasm_bg.wasm` is built by wasm-pack with the release profile in
`crates/stare-wasm/.cargo/config.toml` (opt-level `"z"`, fat LTO, one codegen unit,
`strip`; the regex stack, aho-corasick, memchr and citare-core at opt-level 3) and without
wasm-opt, which made the compressed module larger. Measured 2026-10-03 (gzip -9, brotli 11):

| Build | Raw | gzip | brotli |
|---|---:|---:|---:|
| main before #73 (wasm-pack defaults, wasm-opt -O) | 3,008,251 | 1,047,356 | 746,711 |
| #73 release profile, no wasm-opt | 2,769,808 | 877,310 | 606,251 |
| plus citare without unused regex Unicode tables (citare#46) | 2,538,007 | 815,660 | 582,080 |
| citare v0.5.0, which ships citare#46 | 2,553,624 | 826,044 | 588,268 |
| citare v0.5.2 without embedded data (#117), with #123, 2026-10-05 | 1,651,074 | 605,210 | 443,615 |
| its data bundle, `citare-data-d23ebb063eb8f24b.bin` | 424,260 | 124,747 | 97,901 |
| the same bundle with zopfli, as served (`.bin.gz`) | | 113,812 | |
| main before #153 (citare v0.5.3), 2026-10-17 | 1,777,038 | 644,193 | 470,543 |
| citare v0.6.0 with edition slugs (#153) | 1,778,036 | 645,197 | 470,490 |
| its bundle, `citare-data-72bb280b4d192063.bin` (v0.5.3's `a1dbd84e5cd5ff0a`: 433,931, 125,483, 99,852) | 449,928 | 132,941 | 106,407 |
| the same bundle with zopfli, as served (v0.5.3's: 116,249) | | 123,689 | |
| main before citare v0.7.0, 2026-10-18 | 1,802,588 | 653,599 | 477,547 |
| citare v0.7.0 | 1,808,401 | 656,040 | 478,513 |
| its bundle, `citare-data-0d5ed0510f1b34b4.bin` | 450,896 | 133,024 | 106,464 |
| the same bundle with zopfli, as served | | 123,748 | |
| main before citare v0.7.1, 2026-10-20 | 1,808,632 | 656,368 | 478,918 |
| citare v0.7.1 (its bundle is v0.7.0's, `citare-data-0d5ed0510f1b34b4.bin`) | 1,811,049 | 656,082 | 479,319 |
| main before citare v0.7.2, 2026-10-22 | 1,854,644 | 667,204 | 494,449 |
| citare v0.7.2 | 1,858,787 | 668,148 | 495,198 |
| its bundle, `citare-data-8058901af64a1aff.bin` | 454,062 | 133,306 | 106,908 |
| the same bundle with zopfli, as served | | 124,108 | |
| main before citare v0.7.3, 2026-10-23 | 1,891,970 | 682,319 | 506,108 |
| citare v0.7.3 | 1,891,971 | 681,587 | 505,784 |
| its bundle, `citare-data-389bc858cd837989.bin` | 455,708 | 133,968 | 107,230 |
| the same bundle with zopfli, as served | | 124,517 | |
| citare v0.7.4, 2026-10-25 (main before it built the v0.7.3 row's module; its bundle is v0.7.3's, `citare-data-389bc858cd837989.bin`) | 1,892,055 | 681,637 | 505,662 |
| citare v0.7.5, 2026-10-26 (on main before #249) | 1,897,733 | 685,822 | 507,246 |
| its bundle, `citare-data-3616cc7ab739e178.bin` | 455,944 | 134,025 | 107,072 |
| the same bundle with zopfli, as served | | 124,465 | |
| main before citare v0.7.7, 2027-01-02 | 1,926,816 | 698,541 | 516,526 |
| citare v0.7.7 | 2,015,595 | 728,258 | 538,224 |
| its bundle, `citare-data-7f9457107d6b3bb5.bin` | 489,148 | 154,989 | 116,433 |
| the same bundle with zopfli, as served | | 142,666 | |

The Worker compresses on the fly, less tightly than brotli 11. Bytes on the wire, same day:

| Build | br | zstd | gzip |
|---|---:|---:|---:|
| main preview before #73 | 969,934 | 981,923 | 1,048,261 |
| #73 preview | 783,415 | 790,873 | 875,281 |
| main preview before #117 (citare v0.5.0, embedded), 2026-10-05 | 777,748 | 787,495 | 852,556 |
| #117 preview, module | 561,305 | 578,475 | 604,320 |
| #117 preview, `.bin.gz` bundle, sent as is | 113,812 | 113,812 | 113,812 |
| #117 preview, module plus bundle | 675,117 | 692,287 | 718,132 |

Since #117 the module is built without citare's reporter, edition and court tables
(citare's `embedded-data` feature, off in stare-wasm through `stare`'s own). The build
exports them with `stare-site export-citare-data`, gzipped with zopfli, to
`/data/citare/v1/citare-data-<SHA-256 prefix>.bin.gz`; the prefix is the uncompressed
bundle's, citare's own name for it. `_headers` serves it as `application/gzip`,
`immutable` for a year and with no Content-Encoding, so Cloudflare sends the file as it is
and the browser doesn't decompress it. `/wasm/stare_wasm_bg.json` names it with its gzipped
size, uncompressed size and SHA-256. `web/public/js/wasm.js` fetches it alongside the
module, counts the gzip bytes in the progress bar, gunzips it with `DecompressionStream`,
checks the length and hash, and loads it with `init_data` before `loadWasm()` resolves.
The name changes only when reporters-db or courts-db does, so a stare release
re-downloads the module alone, and a data change the bundle alone.

In Chromium on the previews (median of 9, two rounds, zstd chosen), a first
visit transfers 697,960 bytes of WASM files against 792,477 to 792,540 before; a repeat
visit to the same deploy 900 bytes either way (three 304s, and the bundle from the cache
with nothing sent); a repeat visit after a stare release about 579 KB against 787 KB.
`loadWasm()` takes 250 to 279 ms against 171 to 227 ms, since the gunzip, hash check and
table decode now happen inside it; the first `detect_citations` takes 133 to 140 ms against
227 to 238 ms, and a second one 18 to 21 ms against 101 to 102 ms. Most of the detection
speedup is citare v0.5.2's linear scaling (citare#59), not the split.

The module left is mostly code, the regex engines, plus the Unicode tables regex needs.
opt-level `"z"` everywhere was smaller still before #117 (540 KB brotli against 588 KB)
but doubles citation detection time; keep the matching engines at 3. Check
`twiggy top` and the brotli size when adding a dependency to `stare` or `stare-wasm`.

## Data Source: static.case.law

Plain HTML directory listings served via Cloudflare (not JS-rendered). ~40,622 volumes across hundreds of reporter series.

Per volume:
- `.tar`: per page, a color JPG scan, a bitonal (1-bit G4) TIFF, ALTO OCR XML (every word with
  coordinates), plus METS and CASEMETS (which pages belong to which case)
- `.pdf`: the bitonal TIFFs re-wrapped by ReportLab; no text layer, no color, no case structure
- `.zip`: per-case JSON + HTML + metadata
- `.tar.csv`: tar byte offset manifest
- `.tar.sha256`: tar checksum

Measured on the mirror 2026-09-29: 40,622 zips (76.7 GiB), 39,964 `.tar.csv` (9.7 GiB), 39,964
PDFs (1.79 TiB, about 49 MB on average), and the tars making up most of the rest of the ~10.4 TB.
Sizes vary widely by volume: a2d/31's tar is 102 MB (83 MB of it JPGs) and its PDF 12 MB.

## Organization and infrastructure

This repo is `codexpublicus/stare` in the `codexpublicus` GitHub org, alongside the index
builder (the data build, private), the org's private infrastructure repository (shared zones,
edge rules and the LFS proxy) and `codexpublicus/codexpublicus.org` (umbrella site). The
Gorsuch library is at gorsuch.codexpublicus.org.

Shared Cloudflare values come from the org's infrastructure stack (Pulumi), not from any
per-site config. That stack owns stare.pub's zone, DNS and Custom Domain, the `stare-pub-idx` R2 bucket and
`idx.stare.pub` (since 2026-09-27; see codexpublicus/stare#3), the `codex-data` R2 bucket, the
Workers deploy tokens, the Actions secrets that carry them, and the `preview-stare-pub`
Worker that previews are uploaded to. citare is public and the build fetches it over https,
so no deploy key is needed. This repo runs no Pulumi of its own.

stare.pub has no email of its own. The published contact address is `info@codexpublicus.org`.

### Site releases and deploys (`.github/workflows/`, `cliff.toml`, `wrangler.jsonc`)

stare.pub is the `stare-pub` Worker (Workers Static Assets, `web/dist`, with `worker/index.js`
answering only the requests no file matches that aren't navigations; see "Permanent case
addresses"), attached to the apex
as a Custom Domain. The infrastructure stack declares that domain; `routes` in `wrangler.jsonc`
is empty, and `wrangler deploy` then leaves the domain alone. `workers_dev` is false, so there
is no `stare-pub.nick-441.workers.dev`; its version URLs (`preview_urls`) stay on, and
Cloudflare marks them `noindex`. The one sanctioned path to production is merging the release PR.
Review workflow changes in PRs with care.

Every job runs on GitHub-hosted runners (`runs-on: ubuntu-24.04`), with a timeout. Toolchains
come from their setup actions (`setup-node`, `rust-toolchain`, `setup-uv`); the image has the C
toolchain and `pkg-config` the build needs. The Playwright suite installs Chromium's
headless shell itself, caches it under the image's `ImageOS` and `ImageVersion`, checks its
shared libraries with `ldd` and runs `playwright install-deps` only for any the image lacks.
The build needs no secrets, so a pull request from a fork runs the same checks and build in
site.yml's "Build fork PR (no preview)" job; it gets no secrets, so no preview or smoke test,
and a maintainer pushes the branch here to preview it.
Every job that uses a secret is limited to same-repository PRs, pushes to `main`, a tag, a
dispatch or a merged release PR, and the push, tag and dispatch jobs check
`github.repository` so a fork's copy of a workflow does nothing. No workflow may run on
`pull_request_target` or check out a fork's code where a secret is in reach.

- **Rust toolchain and cache** (#79): `rust-toolchain.toml` pins the Rust version, which CI
  reads; bump it on purpose, since a new rustc changes the cache key and the next `main` run
  starts cold. `Swatinem/rust-cache` uses one key (`shared-key: site`) for every job, and
  only pushes to `main` save it; PRs restore `main`'s and save nothing.
- **Pull requests** (`site.yml`, job "Preview PR") run `cargo fmt --check`, clippy with
  `-D warnings`, `cargo test --workspace`, the WASM build, the JS tests and the Astro build,
  then upload a Worker version and keep one updating comment with its preview URL
  (`https://<version>-preview-stare-pub.nick-441.workers.dev`), then run the Playwright smoke suite
  (`web/e2e/`, `.github/actions/smoke-test`) against that URL. Dependabot's PRs stop after
  the build: a workflow Dependabot triggers sees only Dependabot secrets, and the infrastructure
  stack stores no Workers token there, since a dependency bump runs the new version's build
  scripts.
- **Previews have a Worker of their own**, `preview-stare-pub`: `wrangler versions upload
  --name preview-stare-pub` with the same `wrangler.jsonc`. Cloudflare has no role that can
  upload a version of a Worker and not deploy it, so `CLOUDFLARE_PREVIEW_API_TOKEN`, which any
  branch's workflow can read, reaches that Worker and nothing else. Nothing deploys the Worker:
  it has only version and alias URLs, which Cloudflare marks `noindex` (the smoke test's first
  step checks), and `https://preview-stare-pub.nick-441.workers.dev` serves nothing. A new
  binding, variable or secret for stare.pub's Worker has to work on this one too: what's in
  `wrangler.jsonc` does by itself, a secret set outside it doesn't.
  `versions upload` doesn't send `workers_dev`, `preview_urls` or `routes`, so those in
  `wrangler.jsonc` are stare.pub's Worker's only, and this Worker's version and alias URLs stay
  on by its own setting. Never run `wrangler deploy --name preview-stare-pub`: it would send
  them. Never put stare.pub back in `routes`, which would also let such a deploy move the domain.
- **Which smoke specs a PR runs** (#294): `web/e2e/inputs.js` lists each spec's inputs (the
  files it tests, the WASM, citare's bundle and the reporter map as built, and the live index
  and scans manifests), and `web/e2e/select.mjs` hashes them after the build. A PR skips a
  spec whose hash has a recorded pass and lists it in the job summary as reused from that
  run; the record is a small JSON file in the Actions cache (`smoke-passes-main-*`, which
  every PR reads, and `smoke-passes-pr-<n>-*`). A pass counts only if every test in the spec
  passed on its first try; a failure or flake marks the hash failed, so an older pass of the
  same inputs isn't reused. Pushes to `main`,
  the release PR and a PR labelled `full-smoke` (add it, then re-run the job) run every spec.
  `web/tests/smoke-inputs.test.js` fails the build if a file under `web/` belongs to no spec
  and isn't in `NOT_INPUTS`, or if a spec's inputs import, fetch by path or read a file outside
  them, so a new file or dependency has to go into the map; when unsure, put it in `SHARED`,
  which every spec hashes. The suite runs `fullyParallel` on the runner's workers.
- **Pushes to `main`** (`site.yml`, job "Preview main (not production)") run the same checks
  and upload a version to the `main` preview alias (and the `site-wasm` artifact `release.yml`
  deploys),
  `https://main-preview-stare-pub.nick-441.workers.dev`, and smoke test the uploaded version's own URL.
  A green check on `main` is not a deploy, but a failed smoke test blocks the release, since
  `release.yml` refuses a merge commit whose checks failed.
- **The release PR** (`release-prepare.yml`, on every push to `main`): git-cliff collects the
  Conventional Commits since the last release tag and keeps one open PR from `release/next`,
  "chore(release): next site release", that updates `CHANGELOG.md`. Only `feat`, `fix` and
  `perf` commits touching the site (`web/`, `crates/stare`, `crates/stare-wasm`, `crates/stare-site`, `wrangler.jsonc`, `worker/`,
  `site.yml`, `.github/actions/build-site/` and `.github/actions/build-web/`) after the commit in `scripts/release-baseline` are releasable; docs, chore, ci, test, build, style and refactor are
  hidden, and with nothing releasable there's no PR. The version in the PR is a preview.
- **A new index opens the release PR too** (#378). An index goes live without a commit here, so
  `release-prepare.yml` also runs hourly (minute 23) and compares the live manifest's version
  with `web/src/data/collection.json` at the newest release tag (`scripts/release-due.mjs`). If
  they differ, a job with no write permission runs `npm --prefix web run collection`, and the PR
  takes what it wrote: the snapshot, the README's figures, `llms.txt`'s summary and the social
  image. `scripts/cliff.mjs` adds a "Data" line to the notes of a release whose snapshot names
  another index than the release before, so a data-only release has notes and keeps them when the
  changelog is regenerated. A push's run brings the figures up too. The scheduled run does
  nothing while the open PR already has the live index, for two hours after a release PR merges
  without a tag yet, and after someone closes the PR for that index (the next push reopens it).
  Nothing deploys until the owner merges. Until then the front page (with or without scripts),
  `llms.txt`, the JSON-LD and the social image all give the released index's figures; only the
  footer's index version and /data's charts, which the browser reads live, are newer.
  `scripts/release-next` in the PR holds the commit it was made from, so the PR has a change to
  merge even when a failed release left `CHANGELOG.md` as it would be written again.
- **Releasing** (`release.yml`, when the bot's release PR from `release/next` merges into
  `main`): the merge only starts it, by dispatching `release.yml` on `main` with the PR's
  number, because the `production` environment refuses a run of the merged PR's own event (next
  item). The dispatched run checks that the number is a merged release PR of the bot's, then a
  read-only build job waits for the merge commit's push checks and refuses if any
  failed, then computes the tag from the tags as they stand after the wait, `vYYYY.MM.DD.N` in
  UTC with N one more than the day's highest existing release (`scripts/calver.mjs`). It
  doesn't rebuild the Rust side: it downloads the `site-wasm` artifact (the stare-wasm module
  and citare's data bundle) from the merge commit's successful `site` run on `main`, which
  ran cargo fmt, clippy, the tests and the smoke suite on that exact commit, and reruns only
  the Astro build (`.github/actions/build-web`), since the footer's tag and the changelog
  regenerated for it differ from the main preview's. It has no git credentials on disk while
  npm runs. The artifact is kept 3 days, so re-running a
  release older than that fails at the download. A second job, which runs no build code,
  creates the tag on the merge commit through the API (refusing if it exists elsewhere),
  refuses if a newer release tag exists, creates the GitHub Release with the git-cliff notes,
  runs `wrangler deploy` on the built `web/dist`, attaches that same `web/dist` to the
  release as `stare-site-<tag>.tar.gz` with `stare-site-<tag>.tar.gz.sha256` (a deterministic
  tar: sorted, owner 0, every mtime the merge commit's time, paths relative to `web/dist`;
  read back and checked after upload, and replaced by a re-run), and dispatches
  `release-prepare.yml`. The asset is the durable copy of a release's exact build, which the
  workflow artifacts aren't; the mirror release build packs it. The
  tag, release and deploy share a job because tags and releases made with `GITHUB_TOKEN`
  don't trigger other workflows, so nothing may depend on `on: push: tags` or `on: release`.
  Re-running a failed release reuses the tag already on the merge commit, and refuses once a
  newer release exists, so an old run can't roll production back.
- **The release's Cloudflare token**: the job that tags and deploys runs in the `production`
  environment, whose `CLOUDFLARE_WORKER_API_TOKEN` can deploy the `stare-pub` Worker and nothing
  else, with no zone permission. The environment admits only runs on `main`, with no admin
  bypass. GitHub's docs give a merged pull request's `closed` event the base branch as its ref,
  but the environment rule checks it as `refs/pull/N/merge` and refuses it, which is why the
  release is dispatched on `main`. Never add `refs/pull/*/merge` to the environment: any
  branch's pull request could then read the token. Keep jobs that run build code out of it.
- **A release that fails**: refused by the environment, it leaves no tag, since GitHub applies
  the rule before the job starts. Later, the tag and GitHub Release can exist without the deploy
  or the `stare-site` asset. Use "Re-run failed jobs" on the dispatched run, within 7 days while
  its `release` artifact is kept; secrets are read again, so a replaced token takes effect. If
  `release.yml` itself was at fault, merge the fix and run `gh workflow run release.yml --ref main
  -f pr=<release PR>`, within 3 days while `site-wasm` is kept: it reuses the tag. A fault in
  `wrangler.jsonc` or the site needs a new release, since those come from the merge commit.
- **After a release**, the dispatched `release-prepare.yml` closes a release PR with nothing
  left in it, and if the merged `CHANGELOG.md` kept a preview heading that turned out wrong
  (the PR merged on a later day), opens "chore(release): sync CHANGELOG.md with the release
  tags" from `release/changelog-sync`. Merging that releases nothing.

The footer on every page (`web/src/components/SiteFooter.astro`) is the Codex Publicus
family footer (codexpublicus.org#8): "A project of [tablet] Codex Publicus" linking to
codexpublicus.org, and the GitHub, X and Hugging Face accounts as `rel="me"` icon links.
`web/src/vendor/cp-footer/` holds byte-for-byte copies of the canonical `footer.html` and
`footer.css` from codexpublicus/codexpublicus.org at the commit its README names;
`web/tests/footer.test.js` fails if the component's markup differs from the fragment outside
its two slots, so update the vendored copy first and then the component. stare.pub's slot
(`slot:site-line`) holds "Data terms" (`/data#licences`), the live index's data version
from the manifest's `version` (`Index v2026.10.22`, with the sources its `based_on` names in
the link's title, read in the browser by `web/public/js/dataversion.js`; the manifest's
Last-Modified date for a manifest without a version), and the build (`web/src/lib/version.js`):
on a release, the CalVer tag linking to `/updates#<tag>`; on any other build (PR previews,
the main preview, local), `preview`, with the commit date in its title. It never shows a
commit SHA; the SHA is only in a `data-commit` attribute. The values come from `PUBLIC_RELEASE`,
`PUBLIC_COMMIT` and `PUBLIC_BUILD_DATE`. At phone width the footer is two lines at most
(`smoke.spec.js` checks it). `footer.css` reads the theme from `prefers-color-scheme` and
`data-theme`, but stare.pub's theme switch removes `data-theme` for light, so `layout.css`
points the footer's `--cp-*` tokens at stare.pub's own.

`CHANGELOG.md` is rendered at build time three ways: every release on `/updates` (each with
an anchor named for its tag), the latest tag on /about (its `#whats-new`), and the Atom feed
`/updates.xml` (`web/src/lib/feed.js`). The codexpublicus/stare source isn't published, so
the site links to no GitHub page: the cliff.toml template emits no commit, PR or release
links, and `web/src/lib/changelog.js` strips any link from a CHANGELOG line.

Don't hand-edit `CHANGELOG.md` or push `v*` tags yourself; the workflows own both. Changes to
the workflows need the operator's workflow-scoped token to merge. `release-prepare.yml` opens
its PRs with the yeet GitHub App's token (`YEET_APP_ID` and `YEET_APP_PRIVATE_KEY`, pushed by
the infrastructure stack), so CI runs on them without an approval, and `release.yml` accepts a
release PR only from `codexpublicus-yeet[bot]`. Without those values `release-prepare.yml`
fails; there is no `GITHUB_TOKEN` fallback, and the repo setting "Allow GitHub Actions to
create and approve pull requests" is off. Wrangler is
pinned to 4.156.2, git-cliff to 2.14.2, and Actions by commit SHA. `.mise/config.toml` pins
wasm-bindgen to the version in `Cargo.lock`: wasm-pack runs whatever `wasm-bindgen` is on PATH
to check its version, and a global mise shim with no version set fails that check (#156).
Bump the pin with the lockfile. Locally, `mise run check`,
`mise run build-wasm` and `mise run build-web` run the same steps, `mise run e2e [url]` runs
the smoke suite against a deployed site (the main preview by default), and
`scripts/cliff --unreleased --tag "$(node scripts/calver.mjs)"` previews the next release's notes (`scripts/cliff` is git-cliff with the baseline range and the new index's line; the first release's hand-written summary is in `cliff.toml`).
Nobody deploys by hand; the one exception was the first deploy that created the Worker.

Before each site release, the doc review (`.claude/skills/doc-review/`, #201) checks the
site's pages, the agent files, this file, the READMEs and the CLI's help against what merged
since the commit in `docs/.reviewed-at` and the live static files, and opens one PR with the
fixes. `scripts/changes.sh` there lists the merged PRs, releases and live state.

`idx.stare.pub`'s CORS allows `stare.pub`, its subdomains and the account's workers.dev
subdomain, so previews resolve citations too.

`stare-pub-idx` holds the deployed index. It is protected and `retain_on_delete` in the
infrastructure stack and must never be deleted or recreated; back it up before any change to
its declaration.

Infrastructure changes go through PRs to the org's infrastructure repository, not this repo;
its `AGENTS.md` has the Pulumi, Wrangler and LFS rules that apply across the org.

### The look (#257, #261: `web/src/styles/`, `web/src/components/Brand.astro`, `SiteHead.astro`)

stare.pub wears the Codex Publicus family look (codexpublicus.org#7, D111, D112). The mark is
the family's tablet with stare.pub's letter, a § in the glyph green: `web/scripts/marks.py`
(`mise run marks`) draws it from Source Serif 4's § in two drawings, the full one (40 x 48)
for 32 px and up and a 16 px pixel-grid one with a § in whole pixels, and outlines the
wordmark, "stare.pub" in Cinzel 500 (google/fonts at a pinned commit), into
`web/src/lib/marks.js`; `Brand.astro` sets the tablet at the wordmark's cap height, in the
top bars (16 px, the wordmark hidden under 600 px) and the landing's hero. Being outlines, the
header loads no font and can't shift. The same script writes `favicon.svg` (the small drawing
with a 1 px ground-coloured outline, so it reads on dark tab bars), `favicon-32.png`,
`favicon.ico` (16 and 32 px, pixel for pixel) and the 180 px `apple-touch-icon.png`.

`theme.css` maps the family palette onto the site's tokens for light and `[data-theme="dark"]`
(the head script sets that from the saved choice or `prefers-color-scheme`): ground #f8f7f4,
ink #1d1b18, muted #5d584f, rule #d9d4ca, the green #2f6b5f / #7fbfae for the site's links,
focus and selection, and a dark ground of #161513. Citation links keep a blue of their own
(`--cite`), so a case link reads apart from the site's links. `web/tests/contrast.test.js`
checks every text token at 4.5:1 or more on the backgrounds it's drawn on, in both themes.
The top bars are the ground colour with a rule, the landing and the content pages set their
text in Source Serif 4, and the reader's chrome (top bar, tabs, sidebar, page-view toolbar)
stays in Source Sans 3 for its density.

The web fonts are `font-display: swap` behind metric-matched stand-ins (#261):
`web/scripts/fallback-fonts.py` (run by `mise run fonts`) writes `fonts-fallback.css`, a
face per local system font (Georgia, Times New Roman and Liberation Serif, Noto Serif, DejaVu
Serif; Arial and Liberation Sans, Helvetica, Segoe UI, Roboto, Noto Sans, DejaVu Sans;
Courier New and Liberation Mono, DejaVu Sans Mono) scaled with `size-adjust` to the web font's
frequency-weighted average width, with its ascent, descent and line gap, and the font stacks
in `theme.css` list them after each web font. `SiteHead.astro` preloads Source Serif 4's
regular core file on every page, and the case route's loading line is set in it, so the
preload is used at the first paint there too (an unused preload is a console warning, which
fails the smoke suite).

### The header, the front page and /about (#379)

Every page has one header (`web/src/components/SiteHeader.astro`): the mark, the links Check,
Search, Run a copy and About (`SiteNav.astro`, `aria-current` on the page's own), and the
theme button, after a skip link to the page's `<main id="main" tabindex="-1">`. The front
page's has no mark, since its hero is one, and its skip link goes to the search box. A case's
top bar (`index.astro`) has the same links in a row from 1001 px; narrower, a "Menu"
`<details>` (`#site-menu`) has them, which main.js also closes on Escape, a click elsewhere or
the focus leaving, and which is hidden on a phone while the citation editor is open. The bar
stays 40 px (the sheet's height counts on it), so a citation too long for a phone's bar is cut
short with an ellipsis.

`ThemeButton.astro` is one button for every header. Its glyph is CSS, from `data-theme`.
`ThemeScript.astro`, inline right after the header and the same bytes on every page, shows it
and runs it; until then, and without scripts, it is invisible but keeps its room. Nothing in
the header needs a module, so main.js's graph didn't grow.

The front page is the search box, three Try links, one line with the decisions and years, the
three tool cards, and the "Run your own copy" panel (`OwnCopy.astro`, also on /about). /about
opens by following one citation, Palsgraf, from the box to its permanent address; its pictures
(`web/src/assets/about/`) are lazy, one per theme, and only the one shown is fetched. Its
technical notes are in a `<details>`. `#whats-new`, the one anchor the page had before, is on
the latest release's line: keep it, and keep the section ids there now.

Say exactly what has scans: page scans and archival PDFs exist for Caselaw Access Project
cases (all but the 658 volumes in `scans.js`), and CourtListener's decisions are text only.
`web/e2e/header.spec.js` covers the header on each page and width, without scripts and by
keyboard, the menu, the panel, the anchor and the layout shift.

### Keyboard and screen readers (#270)

The case view is a `<main>` (the tabs and the reader) and an `<aside>` (the sidebar, "Case
details"), with a skip link ("Skip to the case") first, which focuses the case's title
without touching the hash. The title is an `<h1 id="reader-title" tabindex="-1">`; when a case
is shown and the focus is on nothing or on something the case view just hid (the landing's
box after a search, the top bar's editor), `focusCaseTitle` (main.js) moves it there, and a
redraw of the reader keeps it; a case opened by the page's own address on load, before any key
or pointer, leaves the focus alone. The view tabs are ARIA tabs: `role="tablist"`, `<button
role="tab">` with `aria-selected` and `aria-controls`, `role="tabpanel"` on `#reader`,
`#pdf-viewer` and `#page-viewer`, the selected tab alone in the tab order (`showView` keeps
both in step), and the arrow keys, Home and End moving the focus among the tabs shown, with
Enter or Space opening one (manual activation, since a page view fetches its pages when it
opens). The top bar's citation, Copy permalink and View as JSON are `<button>`s; Copy says
"Copied" (or that it couldn't) and announces it through `#copy-status`; Escape in the top
bar's editor puts the focus back on the citation. The mobile sidebar's toggle has a name,
`aria-controls` and `aria-expanded`; opened, the focus moves into the sidebar and Tab stays
among its controls and the toggle, and Escape closes it and returns the focus to the toggle.
`#landing-status` and `#status-bar` are `role="status"`. A citation's preview shows on
keyboard focus as on hover, as a `role="tooltip"` the link names in `aria-describedby`, and
Escape hides it.

`theme.css` gives everything that takes the focus a 2 px `--focus` outline at
`:focus-visible` (zero specificity, so a control's own rule wins; the inputs that set
`outline: none` now show it), and `contrast.test.js` checks `--focus` at 3:1 or more on every
ground it's drawn on, in both themes, beside the 4.5:1 text pairs (`--text-tertiary` and
`--topbar-muted` among them, which #257's palette already brought up to 4.5:1). Under
`prefers-reduced-motion: reduce` every animation and transition is stilled, the spinner and the
WASM bar included. `web/e2e/a11y.spec.js` walks these by keyboard: the tabs, the title's focus
after a search, the top bar's citation, the skip link, the live regions, Copy, a preview on
focus, the mobile sidebar's focus, a visible ring on every control in both themes, and reduced
motion.

### Crawlers and agents (`web/src/lib/robots.js`, `src/data/curated.json`, `public/llms.txt`, `src/lib/sitemap.js`; #171, #161)

The crawl design is D41 and D44 on #171: one canonical URL per case, a sitemap of the site pages
plus a curated set of case pages, and the rest of the corpus not crawled. Every case keeps one
permanent page at `/c/<jurisdiction>/<slug>/<volume>/<page>/`, the citation address the reader
opens (D97, #316; `CASE_PREFIX` and `casePath` in `src/lib/robots.js`, `parseCasePath` in
`public/js/caseaddress.js`), and no URL changes when a case's crawl status does. When several
cases start on one page, each gets `/c/<jurisdiction>/<slug>/<volume>/<page>/<n>/` in CAP's file
order and the bare page path lists them (D59 on #171); an `Allow:` on the page path covers all of
them, and a curated entry for the page drops the `<n>/` entries under it from `robots.txt`.
`robots.txt` has
`Disallow: /c/` plus an `Allow:` line per curated case; the longer rule wins. The one list is
`src/data/curated.json` (empty until #172 picks the set): `src/pages/robots.txt.js` renders
`robots.txt` from it at build time, and the sitemap lists the same cases with each entry's
`lastmod`. Joining or leaving the set changes those two files only. Google reads 500 KiB of
robots.txt, about 10,000 case lines; past that, list a jurisdiction (`"pa/"`), reporter
(`"pa/a2d/"`) or volume (`"pa/a2d/31/"`) as a subpath entry, which replaces the case lines under it in `robots.txt` while
the sitemap keeps listing the cases. `renderRobots` and the build both fail past 500 KiB. Nothing
was ever served under `/case/`, the curated prefix of the first design. `robots.txt` states the content signals `search=yes, ai-input=yes` (D40) with
Cloudflare's Content Signals Policy text, and `ai-train` stays unstated until decided. Cloudflare's
managed robots.txt is off on the zone: before this file existed, stare.pub served the free-plan
default, the policy text with no signals and no rules, which a robots.txt from the Worker replaces.
Turning managed robots.txt on would prepend Cloudflare's own block, AI-crawler disallows included.

The build writes `sitemap.xml` (`stare-crawl-files` in `astro.config.mjs`). Each page's
`<lastmod>` is the last commit touching the page or a file it imports (components, `src/lib`,
`src/data`, `CHANGELOG.md`), not its stylesheets; in a shallow clone, which is every
`site.yml` build, lastmod is left out, and the release build (full history) dates every page.
The same hook fails the build if `robots.txt`, `llms.txt` or the sitemap is missing or wouldn't
parse, if `robots.txt` passes 500 KiB or its `/c/` Allow lines aren't the curated set, or if the
sitemap lists a page `robots.txt` disallows. `llms.txt` is the citation recipe
in plain GETs (manifest, per-volume `.idx.gz` or the volume zip's `CasesMetadata.json`, the case);
update it with any change to the published formats. `idx.stare.pub` and `data.stare.pub` get
their own `Disallow: /` robots.txt from the index builder's publish tasks.

### Self-hosted copies (#231, D119, D146: `mirror-kit/`, `web/public/js/sources.js`, `mirror.js`)

A copy of stare.pub is the site build plus idx.stare.pub's and data.stare.pub's files in one
root: `site -> site.<version>/`, `kit/` (a copy of `mirror-kit/`), and `mirror/` with
`mirror.json`, `idx/` and `data/`, which stare.pub's release process ships as the tier 1 tar.
The server maps `/` to `site/`, `/mirror/` to `mirror/` and `/robots.txt` to the kit's
(`Disallow: /`). `mirror-kit/` has a Caddyfile, `nginx.conf`, `apache.htaccess` with
`apache-vhost.conf`, `compose.yaml` (the official `caddy:2` image, the root mounted
read-only, port `STARE_PORT` or 8080) and the operator's README, which states the six
serving rules all three configurations implement. `scripts/mirror-kit/servers.test.mjs`
runs each server's official image at a pinned tag against a fixture copy and checks every
rule (`mise run test-mirror-kit`; `.github/workflows/mirror-kit.yml` on GitHub-hosted
runners, fork PRs included). A change to `_headers`' immutable paths changes the kit's too.

The reader is the same build on a copy. `sources.js` keeps idx.stare.pub and
data.stare.pub on stare.pub, its subdomains and the `*-stare-pub.nick-441.workers.dev`
previews (`isUpstreamHost`); on any other host it fetches `/mirror/mirror.json` once, with a
top-level await, so no importer runs before the bases settle, and when that is a
`stare-mirror` file at a 1.x `format_version` (`schemas/mirror.v1.schema.json`) the bases
(`INDEX_URL`, `DATA_URL`, `ZIP_URL`, `PDF_URL`, `TAR_URL`, `let` exports) move to
`<origin>/mirror/idx` and `<origin>/mirror/data`. A 404, an HTML fallback page with a 200,
or another format leaves them alone. Build every data URL from these bases at call time or
at module level in an importer; never keep an absolute stare.pub data URL, and pass any
absolute `https://data.stare.pub/...` or `https://idx.stare.pub/...` read out of a data file
(the ledger's `errata`) through `localDataUrl`. `mirror.js` shows "A mirror of stare.pub"
with the release and data date at the top of the page and in the footer line (from
SiteFooter.astro's script), points the canonical link at stare.pub, and words what a copy
lacks by `mirror.json`'s components (`hasFeature`: `cap`/`cl` text, `search`, `pdf/*`
pages, `cap-raw/*` raw scans): "Text not in this copy" in the status line, "Pages not in
this copy" and "Raw scans not in this copy" in the page views, and the search page's
tier 2 note, each linking to the same page on stare.pub and never fetching from it.
`keyMissNote()` is the sentence the /k/ landing adds for a key the copy's ledger lacks. The
head script's preconnects to stare.pub's hosts are left out on a copy (`addLinks`). The
site may not ship anything under `/mirror/`, and the release keys are at
`/.well-known/stare-release-key.pub` and `stare-recovery-key.pub`
(`web/tests/mirror.test.js`). `/self-host/` (`web/src/pages/self-host.astro`) is the short
version for people, linked from every page's header, the front page's and /about's panels,
`llms.txt` and the README; it leads with the download's size and the commands, and quotes the
release key, which `web/tests/selfhost.test.js` checks against the published key and the kit
README.

`stare mirror` (#338, `crates/stare-cli/src/mirror/`) is the client for the signed releases
at `data.stare.pub/releases/` (`stare-mirror-release` 1.x). `install <root>` reads
`latest.json` and `release.json` and checks both minisign signatures against the release key
built into the binary (`release::RELEASE_KEY`, the kit README's; `--pubkey` for another),
refuses another format major or a `signing.public_key` that isn't the key, checks the
torrent's infohashes and pieces root, every component's `files.json.gz` and `SHA256SUMS`, and
the tier 1 tar's SHA-256 and v2 pieces root, extracts it into `<root>.partial/tree` (regular
files, directories and sibling symlinks only), checks every file, pointer and symlink, copies
the signed list into `mirror/releases/<release>/` and renames the tree into place. Origins are
`--origin`s first, then data.stare.pub's and mirror.stare.pub's releases bases, then the
list's `origins`; every pinned file is checked wherever it came from, and a mismatch moves on
to the next origin. HTTPS only, apart from loopback. `verify` rehashes a copy offline against
the release `mirror/mirror.json` names, its list's signature checked again; `scan` checks
sizes and lists files outside the release (`mirror/releases/` excepted). `tests/mirror.rs`
builds signed fixture releases with a key made per test and installs them from a directory
and over the loopback server, resuming a half-downloaded tar. `sync`, `export` and `serve`
aren't built yet.

### Archival PDFs and CourtListener records

The archival per-volume PDF pipeline (#51) and the CourtListener bulk-export pipeline (#83)
are in the index builder, with their runbooks. What they publish, and how the site
and CLI read it, is above: `/cl/c/...` records (`crates/stare/src/cl.rs`) and the archival
PDFs at `pdf/<jurisdiction>/<reporter>/<volume>.pdf`, which the index builder's `pdf-publish`
uploads (D120, D122). `{jur}` is the reporter's jurisdiction code, `us` except the
territories' own reporters (`PDF_JURISDICTIONS` in `web/public/js/sources.js`, a copy of
the index builder's `reporter-jurisdictions.json`; the two change together
or not at all, since the paths are fixed once published). Every PDF's pages are its METS
ORDERs 1 to N, so a case's pages are its `first_page_order` to `last_page_order`.

The case view has three tabs, in this order, with Reader the default. A page view and its
page are in the URL hash, `#a2d/142/148-01~v=pdf&p=3` (`~v=pdf` or `~v=scans`, `p` the
case's page counting from 1; `router.js`'s `parseHash`, mirrored by
`web/src/lib/caseroute.js` for the pre-paint check, the two kept in step by
`web/tests/caseroute.test.js`). A link with one opens that tab at that page; the Reader
takes it out. A hash has a place in the text (`~c=`) or a page view, not both:

- **Reader**: the case's text.
- **Archival PDF** (`web/public/js/pdfviewer.js`, `pdfpages.js`): the case's pages of the
  volume's archival PDF, drawn by PDF.js to a canvas at the device pixel ratio, with PDF.js's
  text layer from the PDF's own invisible OCR text, so it can be selected and copied. It
  fetches the PDF by range requests only (a `PDFDataRangeTransport`, 32 KiB chunks,
  `disableAutoFetch`, `disableStream`): the first chunk gives the length and the
  linearization header, then the cross-reference section and each page shown, and it
  prefetches the next page once one is drawn. A 404 says the volume's PDF isn't published
  yet (f-appx/660) and offers the Raw Scans.
- **Raw Scans** (`web/public/js/scanviewer.js`): CAP's color JPEGs from the volume's tar on
  static.case.law, by range requests through its `.tar.csv`, with the ALTO text. A range
  that fails without an answer, or with a 408, 429 or 5xx (a timeout on a cold tar), is tried
  twice more (`fetchTarBytes`, 250 ms then 500 ms), as the PDF's ranges are. An ALTO that
  still can't be read leaves the scan shown and says so (#254): pageshell.js's `notice()`
  puts "The page's text layer couldn't be loaded" with Retry and Dismiss over the bottom of
  the page area (`#pv-notice`, `role="status"`), absolutely placed so it moves nothing, and
  Retry puts the text layer in when it arrives. `web/e2e/failures.spec.js` drops the ALTO
  ranges once (retried, no notice) and three times (the notice, then Retry).

Both page views share `web/public/js/pageshell.js` (the toolbar, page, zoom, rotation and
text state, keys and gestures; plain logic in `pagezoom.js`, tested in
`web/tests/pagezoom.test.js`); each view supplies how to load, size (`place`, CSS only) and
draw (`render`) its page. The default is fit page, the whole page in the visible part of
the view at most 1200 px wide, or fit width under 600 px; both are recomputed on resize and
orientation change, and the PDF canvas is drawn again at the new size and device pixel
ratio once the size settles, from the page already fetched. Zoom is a percentage of the
printed size (PDF points at 96/72; CAP's scans are 300 dpi), 25% to 400%, by the toolbar,
Ctrl/Cmd + wheel or pinch, anchored at the pointer; a zoomed page pans by dragging and
scrolls under the toolbar, which stays put. The toolbar also has a page box (a number, or
`p. 149` for a printed page) with the printed label beside it (the PDF's page labels, else
the case HTML's `page-label`s), rotate, a Text button that shows the OCR text over a faded
image (hidden but selectable in the PDF otherwise), a link to the page in the archival PDF,
print (the page image alone, from an iframe), and a key help (←/→, +/−, 0 for 100%, f fit
page/width, r rotate, t text, ?). Selected text is painted once (#247):
`web/public/js/selectionpaint.js` (watched by `pageshell.js`) takes the selected text's rects,
turns them into the page's own coordinates, merges each line's into one rect, and draws them
as solid boxes in a layer between the image and the text that is translucent as a whole
(`--selection-bg`, `--selection-opacity` in `theme.css`), with `::selection` transparent on
the text layers, so overlapping OCR boxes no longer paint darker patches. The boxes are
placed in percentages of the page, so zooming, resizing and scrolling need no repaint, and
the layer turns with the page (inside the Raw Scans' turned box; in the PDF, sized and turned
like PDF.js's text layer, which is drawn again on a turn). `selectionchange` is handled at
most once a frame and only for a selection reaching a page view, and the highlight is painted
again when a web font finishes loading (the Raw Scans' OCR text is in the serif face, fetched
when the text is first shown, so the words move under a selection made before it arrives) and
when the text is shown or hidden; copying is the browser's own. Forced colours keep the browser's own selection. The geometry is tested in
`web/tests/selectionpaint.test.js`, and `smoke.spec.js` checks that a selected paragraph is
one colour in both views. The zoom mode is remembered per view in localStorage
(`stare-page-zoom-pdf`, `-scans`), every access in try/catch. Neither view loads anything, its own script included (#265),
until its tab is first opened, and zooming, resizing or rotating fetches nothing more
(`web/e2e/smoke.spec.js` checks this, and the fit at phone, laptop and large sizes). CourtListener records and the 658 volumes CAP published
without scans (`web/public/js/scans.js`, from the index's `no_scans`) hide both tabs, and the
sidebar says "No page scans exist for this volume" instead of the PDF link. The sidebar's
"Download archival PDF" opens the whole volume's PDF at `#page=<first_page_order>`, for
saving or printing.

PDF.js is pdfjs-dist's legacy build, pinned exactly in `web/package.json` and self-hosted:
the `stare-pdfjs` hook in `web/astro.config.mjs` copies `pdf.min.mjs`, the worker,
`jbig2.wasm` (pdfjs-dist 6 decodes JBIG2 in WebAssembly) and their licences into
`web/public/vendor/pdfjs-<version>-p<patch>/` (gitignored) before the dev server or the
build reads `public/`, and `_headers` serves it immutable. The worker is patched
(`web/src/lib/pdfjs-vendor.js`): unpatched, PDF.js finds a page by fetching every page's
dictionary in the flat page tree qpdf writes, which for these linearized files meant
reading most of the volume before the first page showed: in Chromium on 2026-10-26, 2.2 MB
of a2d/142's 3.3 MB and 42 MB of f2d/500's 84 MB, in 1,297 requests. Patched, opening a case
there took 142 KB in 5 requests and 183 KB in 6.
A pdfjs-dist bump updates the version in `web/public/js/pdfjs-path.js` with it, and the
build fails if the patch no longer applies. The site sends no Content-Security-Policy; if
one is added, the view needs `worker-src 'self'`, `connect-src https://data.stare.pub` and
`'wasm-unsafe-eval'`, and no `'unsafe-eval'` (it passes `isEvalSupported: false`).

### Agent files (#161: `reporters.json`, `openapi.json`, `/schemas/`, JSON-LD)

Everything an agent uses is a static file; nothing runs per request (the owner's rule of
2026-10-17 on #161: no Worker routes, no `run_worker_first`). A runtime an agent wants, such as
`stare mcp` (#162), runs on the agent's side against these files.

- **`/reporters.json`** is generated, never hand-written: `stare-site export-reporters
  --manifest <file> web/public/reporters.json` (`crates/stare/src/reporters.rs`) takes the
  names and variations from the citare bundle stare is built with (the edition table, and the
  literal spellings in its reporter map's variation extractors) and the volumes from an index
  manifest. `build-site` and `mise run build-wasm` fetch the live manifest for it, so the site
  build needs idx.stare.pub to be up, and the `site-wasm` artifact carries the file to the
  release like the bundle. Its volumes are a snapshot; the live manifest stays the authority.
  The format is `schemas/reporters.v1.schema.json` (`stare::schemas::REPORTERS_V1`); change
  the schema, the module and `FORMAT` together. A slug citare stops assigning stays in
  `reporters` for one site release with `replaced_by`, the slug that took its editions, and
  no names (`reporters::REPLACED`, D78), then is dropped from `REPLACED`. It is empty now:
  `p-r-r` and `cai-r`, replaced by `pr` and `cai` in citare v0.7.2 (citare#105), were kept
  for site release v2026.10.22.2 and lost `replaced_by` with citare v0.7.3. `p-r-r` is still
  listed, with no names, while the index build holds a volume under it (v2026.10.22: 83).
- **`/openapi.json`** (`web/public/openapi.json`) is hand-written OpenAPI 3.1 for the static
  GETs: the idx manifest, per-volume `.idx.gz` and its parts, the build reports, the CAP zips,
  the CourtListener records (`getClRecord`) and the site's own files, each with its content
  type and Cache-Control as served. GET only, no query parameters, no request bodies. Update it
  with any change to a published path or header.
- **`/schemas/<file>`**: `src/pages/schemas/[name].json.js` publishes `schemas/*.schema.json`
  at the URL each `$id` names, and fails the build if one doesn't match.
- **JSON-LD**: a `WebSite` on `/` and a `Dataset` on `/data` (`src/lib/jsonld.js`,
  `components/JsonLd.astro`), with figures from `collection.json`. The Dataset's `hasPart`
  gives each licence its own sub-dataset (below).
- **Licences** (the owner's ruling of 2026-10-20, D63(1)): CC0 1.0 for the CAP case files
  and anything else republished under its source's CC0 terms; CC BY-NC-ND 4.0, crediting
  stare.pub, for everything else the project produces (the citation index, the manifest and
  build reports, the reporter map, the OpenAPI document and schemas, case pages, other site
  data). `crates/stare/src/license.rs` and `web/src/lib/license.js` hold the two. They appear
  as `license` in `reporters.json` and `cap-glyphs.json`, `info.license` in `openapi.json`,
  `x-license` in each schema, a `license` per `hasPart` and per download in the `/data`
  JSON-LD, and in prose in `llms.txt` and on `/data`. A new published JSON file must
  state one, or the tests below fail. The code licence (Polyform Shield) is separate.
- **Upstream attribution** (the owner's ruling D65, 2026-10-20). Where stare.pub republishes
  another project's data, that data keeps its own licence and credit:
  - reporters-db and courts-db (Free Law Project, BSD 2-Clause): `license.rs` has
    `REPORTERS_DB` and `COURTS_DB`, with their LICENSE files copied verbatim into
    `crates/stare/src/licenses/` (`tests/upstream_licenses.rs` checks the copies against the
    submodules in the citare checkout stare is built with; a citare bump that changes one
    fails there). `reporters.json` has `sources`: reporters-db, the commit the citare bundle
    records, its licence and text, and the fields from it (`REPORTERS_DB_FIELDS`). The citare
    data bundle is binary, so `export-citare-data` writes a sidecar next to it,
    `/data/citare/v1/citare-data-<hash>.json` (`stare::data::Sidecar`), with the bundle's CC
    BY-NC-ND licence and both upstreams' sections, commits, licences and texts. `_headers`
    serves the sidecar as JSON. The `/data` JSON-LD names both in `isBasedOn` on the reporter
    map and the `#citare-data` part.
  - `sources` is a list with one entry per source, each saying what it `contributes` (the
    owner's ruling D67, 2026-10-21). Some names, variations and editions come from citare's own
    supplements (`data/reporters-local.json`, `data/laws-local.json` in codexpublicus/citare),
    so both `sources` lists end with a citare entry (`stare::license::citare`): the citare
    commit stare is built with (`CITARE_COMMIT`, checked against `Cargo.lock`'s by
    `tests/upstream_licenses.rs`, so a citare bump fails until it's updated) and the project's
    CC BY-NC-ND licence with stare.pub as the source, no text or copyright line. Rows aren't
    marked by source. The JSON-LD adds citare's supplements to both parts' `isBasedOn`.
  - CourtListener records carry the Public Domain Mark 1.0 that CourtListener puts on its bulk
    data (`PUBLIC_DOMAIN_MARK`), in `license`, and `attribution`: CourtListener, Free Law
    Project, and the export date (`COURTLISTENER`; `CaseJson::license`/`attribution`).
    The index builder's record writer adds both. The JSON-LD's CourtListener `isBasedOn` states the
    mark, and the records are their own part (`#courtlistener-records`) under it.
  - The index manifest (`Manifest::license`), build reports and `reports/index.json` take a
    `license` (CC BY-NC-ND, stare.pub as the source) that the index builder writes; the report
    schemas accept it, and files from before it have none.
  - They also take an optional `based_on` (D67, `Manifest::based_on`, the report schema's
    `$defs/based_on`): what the build is made from, as facts with URLs, the Caselaw Access
    Project (CC0 1.0) and CourtListener's bulk data (Public Domain Mark 1.0, Free Law Project).
    The index builder writes `stare::license::index_based_on()`. No licence terms or legal
    conclusions go in it.

`crates/stare-site/tests/agent_files.rs` validates an exported `reporters.json` against its
schema and `openapi.json` against the OpenAPI 3.1 schema (vendored in `tests/fixtures/`), and
checks that the OpenAPI describes GETs only and that its refs resolve. `web/tests/agentfiles.test.js`
covers the JSON-LD and `llms.txt`'s links; both check that every published JSON file states a
licence, and `web/e2e/agents.spec.js` checks the deployed
site serves all of it.

Per-case JSON (`data.stare.pub/case/<slug>/<vol>/<page>.json`, the issue's third static piece)
waits on the index builder: it's a one-time write of about 7M objects from the zips plus the
CourtListener records, a new data build rather than a site change.

### The `stare` binary and `stare mcp` (#162)

The design was accepted as D148 (#162). The
orchestration `stare resolve` and `stare check` run is `stare_cli::engine`: `Sources` (the
index and data locations and the manifest), `fetch` (cache, then source), `resolve`, `check`
(`check_text` returns a `CheckReport`, whose citations serialize to `stare check --json`
field for field) and `case_text` (single zip entries: from the cache, a whole cached zip, a
mirror's zip on disk, or range requests through `stare::ziprange`, cached under
`zips/<slug>/<folder>/<entry>`). `main.rs` keeps argument parsing and printing.
`crates/stare-cli/tests/cli_golden.rs` holds the CLI to its golden output byte for byte, from a
mirror directory and over a loopback HTTP server (`tests/common`).

`stare mcp` (`stare_cli::mcp`, cargo feature `mcp`, default on) serves MCP over stdio with
rmcp, pinned exactly. The engine stays synchronous; tool calls run on tokio's blocking pool.
The session pins the live build's own manifest (`v/<version>/manifest.json`) at its first
lookup, or `--index-version`'s, until `index_info(refresh: true)`; cursors carry the version
and are refused under another (`stale_cursor`). Every result's `meta` has the index version,
the server version, whether no request was made, and each source with its stated licence
(`mcp/meta.rs`). Misses are statuses; tool errors carry a code (`mcp/error.rs`). The tools'
schemas are `mcp/schema.rs`. `tests/mcp.rs` (protocol, in process), `tests/mcp_golden.rs`
(vectors in `tests/mcp/`, through a child process) and `tests/mcp_live.rs` (`mise run
mcp-smoke`, not in CI) test it; `check_brief`'s citations equal `tests/golden/check.json`
once `case_ref` and `reader_url` are dropped.

The binary is SemVer, `stare-cli-vX.Y.Z` tags, apart from the site's CalVer: pushing one runs
`.github/workflows/stare-cli-release.yml`, which builds static x86_64 and aarch64 musl
binaries with cargo-zigbuild (profile `dist`) and attaches them to a GitHub Release on this
repository, not marked latest (D149), with notes from `cliff-cli.toml`. The site's tooling
reads only `v*` tags. Bump `crates/stare-cli/Cargo.toml`'s version with the tag; the workflow
refuses a tag that doesn't match.

## Current Status

- **Live**: stare.pub serves the Astro site from the `stare-pub` Worker (since 2026-09-29; the
  old Pages project is deleted by #41). CI deploys it when a release PR merges (#60), so
  production is the latest `vYYYY.MM.DD.N` release tag, and `main` can be ahead of it.
- **Live**: `idx.stare.pub` (R2 bucket `stare-pub-idx`) serves the citation index files. The
  live build is the one the root `manifest.json`'s `version` names; on 2026-11-16 that was
  `v2026.11.05.3`, the unified `.idx.gz` index (`idx: 1`): CAP's 40,622 volume folders under
  401 slugs and 6,920,598 cases, plus 1,071,253 `cl` lines into the 863,228 CourtListener
  records (export 2026-09-30) and `via=cl:` aliases, with 574 slugs in `reporters`, 425 in
  `aliases`, the full-text search tree and the `/d/` decision-route tables under its `base`,
  and its `based_on` naming CAP and CourtListener's bulk data.
- **Live**: the court record key ledger at `data.stare.pub/crk/ledger/` (v2026.11.08 on
  2026-11-16), which `/k/<key>/` reads, and the archival PDFs at `data.stare.pub/pdf/`:
  39,963 of CAP's 40,622 volumes, the 658 without page scans having none
  (`pdf/manifest.json`).
- **Live**: self-hosted copies. Release v2026.11.11 (sequence 1) is the first, tier 1 only,
  named by `data.stare.pub/releases/latest.json`; `mirror.stare.pub` serves it as an example
  copy, and stare.pub's `/self-host/` page and `mirror-kit/README.md` say how to run one.
- **Zips**: the site and the CLI fetch case zips from `https://data.stare.pub/cap/<reporter>/<volume>.zip`
  (our copy, #27), and the volume PDF link opens our archival PDF at
  `https://data.stare.pub/pdf/<jurisdiction>/<reporter>/<volume>.pdf#page=N`. Tars and
  `.tar.csv` still point at static.case.law.
- **Mirror**: complete. The local mirror holds 40,622 zips and 39,964
  each of tars, `.tar.csv` and PDFs (counted 2026-09-29; checksums not yet audited, and a2d/142.tar fails its `.tar.sha256`, see #77); the dataset is read-only and the
  aria2 `codex-mirror` container is stopped.
- **Pending, tracked by issue** (`gh issue list -R codexpublicus/stare`):
  - #42: `codex-data` contents and `data.stare.pub` exposure (tier 1 uploaded 2026-09-29)
  - #51: archival per-volume PDFs (pipeline in the index builder; published, above)
  - #52, #61: Akoma Ntoso case text (profile in codexpublicus/exemplar); parallel-citation display
  - #10 — a computable court record key, a stable identifier for every decision (the ledger
    and `/k/` addresses are live, above)
  - #231 — self-hosted copies: tier 1 and the kit are live (#321); tiers 2 to 4 aren't
    published
  - #8 — add case sources beyond CAP
  - #7 — pass-through citation resolver for cases this repo doesn't hold
  - #6 — offline, self-hosted law reference library, US then other countries
  - #5 — shared design system review across Codex Publicus sites
  - #1 — adopt the shared Codex Publicus page viewer

  Beyond these, see issues for anything not listed here.

## Development Phases

1. **Mirror static.case.law** (done 2026-09-29): every tar, PDF, zip and metadata file, on local storage
2. **Citation index + CLI tool** (done): the per-volume index at idx.stare.pub, built by the index builder, and the Rust `stare` CLI (`stare resolve a2d 31 647` → text)
3. **Web tool (WASM)** (live at stare.pub): citare and stare-wasm in the browser, zip extraction, served by the `stare-pub` Worker; PDF as fallback viewer link
4. **DuckLake** — process zips into Parquet, build catalog, assign stable case IDs
5. **RoaringBuckets search** (live) — the index builder's search tree under each index build, read by the search page
6. **Page viewer** (live) — the Raw Scans view: tar range access and the ALTO text layer, beside the Archival PDF view
7. **MCP server** (M1 built, #162) — `stare mcp`, below; M2 adds pin pages, more tools, HTTP on loopback and macOS and Windows builds
8. **IPFS distribution** — pin tars + PDFs from the local mirror (alongside Phase 6)
9. **CourtListener integration** (records and parallel citations live since index v2026.10.22) — citation graph first, then post-2018 cases (text-only), then full pre-2018 merge if warranted. See `search-plan.md` for decision rationale. Worth asking Free Law Project about PDFs/scans before committing to text-only tier.

## Language & Tooling Preferences

- **Rust** for CLI tool + core lookup library (compiles to native CLI and WASM from same codebase)
- **Python** (using `uv run python`, never bare `python`) for build tools: index builder, DuckLake pipeline, RoaringBuckets generator
- DuckDB for data processing and DuckLake
- `ruff` for Python linting/formatting
- Docker compose for services

## Infrastructure

The data build runs on the operator's own hardware, beside the local mirror; the index
builder's AGENTS.md describes it. Inspect corpus files from the mirror there, never from
static.case.law.

## Key Context

- Harvard CAP API died March 2024. Search died September 2024. static.case.law still serves bulk data.
- The tars are the irreplaceable assets: the color scans, the bitonal images and the ALTO word geometry exist only there. The PDFs can be regenerated from the tars' TIFFs; the text can be re-derived.
- Ravel/LexisNexis exclusivity expired March 2024. All data is public domain / CC0.
- Rate limit scraping: max 1-2 req/sec, identify in User-Agent.
