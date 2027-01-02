// Whether a run of release-prepare.yml updates the release PR, and whether the PR has to
// bring the figures up to the live index (#378, #363).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { isReleaseLanding, releaseDue } from '../release-due.mjs';

const OLD = 'v2026.11.05.3';
const NEW = 'v2027.01.01.1';
const hourly = { event: 'schedule', live: NEW, main: OLD, released: OLD, pr: null, landing: null };
const push = { ...hourly, event: 'push', message: 'fix(web): a fix (#1)' };

describe('isReleaseLanding', () => {
  test('the release PR\'s own merge, and not the changelog sync\'s (#363)', () => {
    assert.ok(isReleaseLanding('chore(release): next site release (#390)\n\nMerging this PR releases the site'));
    assert.ok(isReleaseLanding('chore(release): next site release'));
    assert.ok(!isReleaseLanding('chore(release): sync CHANGELOG.md with the release tags (#359)'));
    assert.ok(!isReleaseLanding('fix(web): say chore(release): next site release'));
    assert.ok(!isReleaseLanding('chore(release): next site release notes wording (#9)'));
    assert.ok(!isReleaseLanding(''));
  });

  test('matches the title release-prepare.yml gives the PR', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/release-prepare.yml', import.meta.url), 'utf8');
    const titles = [...workflow.matchAll(/^ +title: "(.*)"$/gm)].map((m) => m[1]);
    assert.deepEqual(titles.map((t) => isReleaseLanding(`${t} (#1)`)), [true, false]);
  });
});

describe('on the schedule', () => {
  test('a live index the last release doesn\'t have updates the PR and its figures', () => {
    const d = releaseDue(hourly);
    assert.deepEqual([d.run, d.figures], [true, true]);
    assert.match(d.why, /v2027\.01\.01\.1.*v2026\.11\.05\.3/);
  });

  test('so does a rollback to an earlier index', () => {
    assert.equal(releaseDue({ ...hourly, live: OLD, main: NEW, released: NEW }).run, true);
  });

  test('nothing to do when the last release has the live index', () => {
    assert.deepEqual(releaseDue({ ...hourly, main: NEW, released: NEW }).run, false);
  });

  test('a snapshot committed to main by hand isn\'t a release', () => {
    const d = releaseDue({ ...hourly, main: NEW });
    assert.deepEqual([d.run, d.figures], [true, false]);
  });

  test('an open PR that has the live index is left alone, so its checks don\'t rerun every hour', () => {
    assert.equal(releaseDue({ ...hourly, pr: { state: 'OPEN', index: NEW } }).run, false);
    assert.equal(releaseDue({ ...hourly, pr: { state: 'OPEN', index: OLD } }).run, true);
  });

  test('a PR closed by hand stays closed for that index', () => {
    assert.equal(releaseDue({ ...hourly, pr: { state: 'CLOSED', index: NEW } }).run, false);
    assert.equal(releaseDue({ ...hourly, pr: { state: 'CLOSED', index: OLD } }).run, true);
  });

  test('waits for a release in progress, but not for one that failed', () => {
    assert.equal(releaseDue({ ...hourly, landing: { minutes: 15 } }).run, false);
    assert.equal(releaseDue({ ...hourly, pr: { state: 'MERGED', index: NEW }, landing: { minutes: 180 } }).run, true);
  });

  test('fails when the live index can\'t be read', () => {
    assert.throws(() => releaseDue({ ...hourly, live: null }), /live index/);
  });
});

describe('on a push or a dispatch', () => {
  test('always updates the PR, with the figures when main\'s are behind', () => {
    assert.deepEqual([releaseDue(push).run, releaseDue(push).figures], [true, true]);
    const current = releaseDue({ ...push, main: NEW, pr: { state: 'OPEN', index: NEW } });
    assert.deepEqual([current.run, current.figures], [true, false]);
    assert.equal(releaseDue({ ...push, event: 'workflow_dispatch', message: '', landing: { minutes: 1 } }).run, true);
  });

  test('a fix pushed after a failed release still gets a PR', () => {
    assert.equal(releaseDue({ ...push, message: 'test: fix a test (#2)', landing: { minutes: 10 } }).run, true);
  });

  test('leaves the release PR\'s own merge to release.yml, and not the sync\'s', () => {
    assert.equal(releaseDue({ ...push, message: 'chore(release): next site release (#390)' }).run, false);
    assert.equal(releaseDue({ ...push, message: 'chore(release): sync CHANGELOG.md with the release tags (#359)' }).run, true);
  });

  test('an index host that doesn\'t answer doesn\'t hold up a code release\'s PR', () => {
    const d = releaseDue({ ...push, live: null });
    assert.deepEqual([d.run, d.figures], [true, false]);
  });
});
