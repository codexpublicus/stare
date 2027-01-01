// Reads the newest self-hosted copy's release (#378, #379): web/scripts/collection.mjs writes
// it to web/src/data/release.json before every site build, and the front page, /about and
// /self-host/ take the release's name, date and download size from there.
//
// From data.stare.pub/releases/: latest.json names the newest release and pins its
// release.json by SHA-256 and size; release.json gives each published tier's tar.
// Anything missing or inconsistent throws: the site build fails rather than ship a size it
// couldn't read.
import { createHash } from 'node:crypto';

const RELEASE = /^v\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}/;

function need(cond, what) {
  if (!cond) throw new Error(`release: ${what}`);
}

/** The figures the pages use, from a release.json. */
export function releaseFigures(release) {
  need(release?.format === 'stare-mirror-release' && /^1\./.test(release.format_version ?? ''),
    `release.json is ${release?.format} ${release?.format_version}, not stare-mirror-release 1.x`);
  need(RELEASE.test(release.release ?? ''), `release.json has no release name: ${JSON.stringify(release.release)}`);
  need(DAY.test(release.created ?? ''), `release.json created is not a date: ${JSON.stringify(release.created)}`);
  need(DAY.test(release.data_date ?? ''), `release.json data_date is not a date: ${JSON.stringify(release.data_date)}`);
  const tiers = Object.keys(release.tiers ?? {}).map(Number).sort((a, b) => a - b);
  need(tiers.includes(1) && tiers.every((n) => Number.isInteger(n) && n > 0), `release.json has no tier 1, or an odd one: ${JSON.stringify(tiers)}`);
  const bytes = release.tiers['1'].tar?.bytes;
  need(Number.isInteger(bytes) && bytes > 0, `release.json tiers.1.tar.bytes is not a size: ${JSON.stringify(bytes)}`);
  return {
    release: release.release,
    date: release.created.slice(0, 10),
    data_date: release.data_date.slice(0, 10),
    // The tiers the release publishes. The pages say "Not yet" of the others.
    tiers,
    tier1_bytes: bytes,
  };
}

async function getBytes(fetchFn, url) {
  let res;
  try {
    res = await fetchFn(url);
  } catch (err) {
    throw new Error(`release: couldn't fetch ${url}: ${err.message}`);
  }
  need(res.ok, `HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function parse(bytes, url) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (err) {
    throw new Error(`release: ${url} is not JSON: ${err.message}`);
  }
}

/** Reads the newest release's figures, or `version`'s. */
export async function readRelease({
  releases = 'https://data.stare.pub/releases',
  version,
  fetch: fetchFn = (...args) => globalThis.fetch(...args),
} = {}) {
  const root = releases.replace(/\/$/, '');
  if (version) {
    need(RELEASE.test(version), `not a release: ${JSON.stringify(version)}`);
    const url = `${root}/${version}/release.json`;
    return releaseFigures(parse(await getBytes(fetchFn, url), url));
  }
  const latestUrl = `${root}/latest.json`;
  const latest = parse(await getBytes(fetchFn, latestUrl), latestUrl);
  need(RELEASE.test(latest.release ?? ''), `latest.json names no release: ${JSON.stringify(latest.release)}`);
  const url = `${root}/${latest.release}/release.json`;
  const bytes = await getBytes(fetchFn, url);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  need(sha256 === latest.release_json?.sha256, `${url} isn't the file latest.json pins (SHA-256 ${sha256})`);
  const figures = releaseFigures(parse(bytes, url));
  need(figures.release === latest.release, `${url} is release ${figures.release}`);
  return figures;
}
