// The newest self-hosted copy's release, as web/src/data/release.json has it (release-read.js),
// and what each tier of a copy adds.
import release from '../data/release.json' with { type: 'json' };

export { release };

/** 468326400 -> "468 MB", 1230000000 -> "1.2 GB": decimal units, as disks and downloads are sold. */
export function formatBytes(n) {
  if (!Number.isInteger(n) || n < 1_000_000) throw new RangeError(`formatBytes expects at least a megabyte, got ${n}`);
  if (n < 999_500_000) return `${Math.round(n / 1e6)} MB`;
  return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')} GB`;
}

/** The download: the tier 1 tar. */
export const copySize = formatBytes(release.tier1_bytes);

// What tiers 2 to 4 add and the disk each needs: the plan mirror-kit/README.md gives
// (tests/release.test.js checks the disks against it). A plan, not a measurement: no release
// publishes them yet, and `published` turns true in the first build after one does.
export const LARGER_TIERS = [
  { tier: 2, name: 'text', what: 'Case text and search', disk: '128 GB SSD' },
  { tier: 3, name: 'pages', what: 'Archival PDFs', disk: '2 TB SSD' },
  { tier: 4, name: 'scans', what: 'Color originals', disk: 'about 12 TB' },
].map((t) => ({ ...t, published: release.tiers.includes(t.tier) }));

/** True while the download is all there is. */
export const onlyTier1 = LARGER_TIERS.every((t) => !t.published);
