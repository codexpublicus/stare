#!/usr/bin/env node
// Decides what a run of release-prepare.yml does (#378): whether it updates the release PR,
// and whether the PR has to bring the collection's figures up to the live index.
//
//   node scripts/release-due.mjs
//
// reads the live index's version from idx.stare.pub (STARE_INDEX_URL overrides it), the
// figures' snapshot (web/src/data/collection.json) on main and at the newest release tag from
// git, and from the environment EVENT (the workflow's event), MESSAGE (a push's head commit
// message) and PR (the newest release PR, {"state", "index"}, or nothing). Writes run=, figures=
// and index= to GITHUB_OUTPUT. Needs the full history with its tags.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { newestCalver } from './calver.mjs';

export const SNAPSHOT = 'web/src/data/collection.json';

// The release PR's title, which its squash merge commit takes. The changelog sync's PR is
// chore(release) too, and merging it releases nothing, so the whole title is matched (#363).
const LANDING = /^chore\(release\): next site release(?: \(#\d+\))?$/;
// A release takes ten minutes or so; release.yml's own limits add up to about two hours.
const RELEASE_MINUTES = 120;

/** Whether a commit message is the release PR's own merge. */
export function isReleaseLanding(message) {
  return LANDING.test(String(message).split('\n')[0].trim());
}

/**
 * @param live the live index's version, or null if it couldn't be read
 * @param main the index of the snapshot on main
 * @param released the index of the snapshot at the newest release tag
 * @param pr the newest release PR, { state: OPEN | CLOSED | MERGED, index }, or null
 * @param landing the newest merged release PR with no tag yet, { minutes } since, or null
 */
export function releaseDue({ event, message = '', live, main, released, pr, landing }) {
  const skip = (why) => ({ run: false, figures: false, why });
  const run = (why) => ({ run: true, figures: live !== null && live !== main, why });
  if (event !== 'schedule') {
    if (isReleaseLanding(message)) return skip('the head commit is the release PR landing; release.yml handles it');
    if (live === null) return run('the live index couldn\'t be read, so the figures stay as they are on main');
    return run(`a ${event}`);
  }
  if (live === null) throw new Error('couldn\'t read the live index\'s version');
  if (live === released) return skip(`the last release has the live index, ${live}`);
  if (landing && landing.minutes < RELEASE_MINUTES) return skip('a release is in progress');
  if (pr && pr.state !== 'MERGED' && pr.index === live) {
    return skip(pr.state === 'OPEN' ? `the open release PR has the live index, ${live}` : `the release PR for ${live} was closed`);
  }
  return run(`the live index is ${live}, and the last release has ${released}`);
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

async function liveVersion(index) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(`${index}/manifest.json`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { version } = await res.json();
      if (!/^v\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(version)) throw new Error(`no version: ${JSON.stringify(version)}`);
      return version;
    } catch (err) {
      console.warn(`::warning::${index}/manifest.json: ${err.message}`);
      if (n === 3) return null;
      await new Promise((done) => setTimeout(done, 5000));
    }
  }
}

async function main() {
  const { EVENT, MESSAGE = '', PR = '', GITHUB_OUTPUT, STARE_INDEX_URL = 'https://idx.stare.pub' } = process.env;
  const indexAt = (ref) => JSON.parse(git('show', `${ref}:${SNAPSHOT}`)).index_version;
  const tag = newestCalver(git('tag', '--list', 'v*').split('\n'));
  const landed = git('log', '--format=%ct %s', `${tag}..HEAD`).split('\n')
    .map((line) => /^(\d+) (.*)$/.exec(line))
    .find((m) => m && isReleaseLanding(m[2]));
  const live = await liveVersion(STARE_INDEX_URL);
  const due = releaseDue({
    event: EVENT,
    message: MESSAGE,
    live,
    main: indexAt('HEAD'),
    released: indexAt(tag),
    pr: PR ? JSON.parse(PR) : null,
    landing: landed ? { minutes: (Date.now() / 1000 - Number(landed[1])) / 60 } : null,
  });
  console.log(`${due.run ? 'Updating the release PR' : 'Nothing to do'}: ${due.why}.${due.figures ? ` Its figures move to ${live}.` : ''}`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `run=${due.run}\nfigures=${due.figures}\nindex=${live ?? ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
