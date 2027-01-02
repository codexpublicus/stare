// git-cliff for the site's release notes (scripts/cliff runs this). Two things git-cliff
// doesn't do by itself:
//
// - it counts only commits after the baseline in scripts/release-baseline (the history before
//   the first release is summarized by hand in cliff.toml). An explicit range among the
//   arguments (PREV..TAG) replaces the baseline range.
// - a release whose figures (web/src/data/collection.json) come from another index build than
//   the release before gets a "Data" line that says so (#378). No commit says it: the release PR
//   itself brings the figures in, and its merge is a chore(release) commit, which is hidden.
//   The line comes from the two snapshots in git, so regenerating the changelog gives it again.
//
// Takes git-cliff's --unreleased, --tag, --output, --strip and --context, and a range.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { figures } from '../web/src/lib/collection-figures.js';
import { newestCalver } from './calver.mjs';
import { SNAPSHOT } from './release-due.mjs';

// The newest release before these lines began. It and the ones before keep the notes they
// were published with.
const SINCE = 'v2027.01.02.1';
const isAfter = (tag) => tag !== SINCE && newestCalver([SINCE, tag]) === tag;

export function indexNote(c) {
  const f = figures(c);
  return `Index ${c.index_version}: ${f.decisionsLabel} from ${f.yearSpan}, with CourtListener's export of ${c.courtlistener.export}`;
}

// A commit and a release as git-cliff's context has them, with every field it requires.
const HOSTS = ['github', 'gitlab', 'gitea', 'bitbucket', 'azure_devops'];
const perHost = (value) => Object.fromEntries(HOSTS.map((h) => [h, value]));
const noteCommit = (message) => ({
  id: '', message, body: null, footers: [], group: '<!-- 0 -->Data', breaking_description: null, breaking: false,
  scope: null, links: [], author: { name: null, email: null, timestamp: 0 }, committer: { name: null, email: null, timestamp: 0 },
  conventional: true, merge_commit: false, statistics: { files_changed: 0, additions: 0, deletions: 0 }, extra: null,
  ...perHost({ username: null, pr_author: null, pr_title: null, pr_number: null, pr_numbers: [], pr_labels: [], is_first_time: false }),
  raw_message: `data: ${message}`,
});
const emptyRelease = (version, timestamp, previous = null) => ({
  version, message: null, commits: [], commit_id: null, timestamp, previous, repository: null, commit_range: null,
  submodule_commits: {}, statistics: null, extra: null, bump_type: null, ...perHost({ contributors: [] }),
});

/**
 * git-cliff's context (newest release first) with the index lines added.
 * @param snapshotAt the collection.json at a tag, or in the checkout for null; null if none
 * @param previousTag the release tag before a tag, or before the checkout for null
 * @param pending whether the output covers what the newest tag doesn't have yet
 * @param tag the version the unreleased entry takes, or null
 * @param releases every release tag the output covers, { version, timestamp }: git-cliff
 *   leaves one with no listed commits, such as a data-only release, out of the full changelog
 */
export function withIndexNotes(context, { snapshotAt, previousTag, pending, tag = null, releases = [], now = Math.floor(Date.now() / 1000) }) {
  const noteFor = (at) => {
    const before = previousTag(at);
    const [a, b] = [before && snapshotAt(before), snapshotAt(at)];
    return a && b && a.index_version !== b.index_version ? indexNote(b) : null;
  };
  const add = (release, note) => (note ? { ...release, commits: [noteCommit(note), ...release.commits] } : release);
  const isPending = (r) => pending && r.version === tag;
  const out = context.map((r) => {
    if (isPending(r)) return add(r, noteFor(null));
    return r.version && isAfter(r.version) ? add(r, noteFor(r.version)) : r;
  });
  for (const { version, timestamp } of releases) {
    const note = isAfter(version) && !out.some((r) => r.version === version) && noteFor(version);
    if (!note) continue;
    const newer = out.filter((r) => isPending(r) || (r.version && newestCalver([r.version, version]) === r.version)).length;
    out.splice(newer, 0, add(emptyRelease(version, timestamp, emptyRelease(previousTag(version), 0)), note));
  }
  if (pending && !out.some(isPending)) {
    const note = noteFor(null);
    if (note) out.unshift(add(emptyRelease(tag, now, emptyRelease(previousTag(null), 0)), note));
  }
  return out;
}

/** git-cliff's arguments, split into what selects the commits and what renders them. */
export function splitArgs(args) {
  const out = { select: [], render: [], context: false, range: false, tag: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--context') out.context = true;
    else if (a === '--output' || a === '--strip') out.render.push(a, args[++i]);
    else if (a === '--tag') out.select.push(a, (out.tag = args[++i]));
    else if (a === '--unreleased') out.select.push(a);
    else if (!a.startsWith('-') && a.includes('..')) {
      out.range = true;
      out.select.push(a);
    } else throw new Error(`scripts/cliff: unknown argument ${a}`);
  }
  return out;
}

function main() {
  const { select, render, context, range, tag } = splitArgs(process.argv.slice(2));
  const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit'], ...options });
  const quiet = (...args) => {
    try {
      return run('git', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const root = run('git', ['rev-parse', '--show-toplevel']).trim();
  if (!range) select.unshift(`${readFileSync(new URL('./release-baseline', import.meta.url), 'utf8').split('\n')[0]}..`);
  const before = JSON.parse(run('git', ['cliff', ...select, '--context']));
  const after = withIndexNotes(before, {
    snapshotAt: (at) => {
      const text = at === null ? readFileSync(`${root}/${SNAPSHOT}`, 'utf8') : quiet('show', `${at}:${SNAPSHOT}`);
      return text && JSON.parse(text);
    },
    previousTag: (at) => quiet('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', at === null ? 'HEAD' : `${at}^`)?.trim() ?? null,
    pending: !range,
    tag,
    releases: range || select.includes('--unreleased') ? [] : run('git', ['tag', '--merged', 'HEAD', '--list', 'v*', '--format=%(refname:short) %(committerdate:unix)%(*committerdate:unix)'])
      .split('\n').map((line) => line.split(' ')).filter(([version]) => /^v\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version))
      .map(([version, time]) => ({ version, timestamp: Number(time) })),
  });
  const json = JSON.stringify(after);
  if (context) process.stdout.write(`${json}\n`);
  else process.stdout.write(run('git', ['cliff', '--from-context', '-', ...render], { input: json }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
