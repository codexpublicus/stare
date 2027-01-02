// The release notes' line for a new index (#378): scripts/cliff adds it to git-cliff's
// context for each release whose figures come from another index than the release before.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseChangelog } from '../../web/src/lib/changelog.js';
import { indexNote, splitArgs, withIndexNotes } from '../cliff.mjs';

const snapshot = (index_version, decisions = 8_243_317, over = {}) => ({
  index_version, decisions, first_year: 1658, last_year: 2026, sources: ['cap', 'courtlistener'],
  cap: { cases: 6_920_598 }, courtlistener: { export: '2026-12-31', records: 1 }, ...over,
});
const OLD = snapshot('v2026.11.05.3', 7_783_826);
const NEW = snapshot('v2027.01.01.1');
const release = (version, n = 0) => ({ version, commits: Array.from({ length: n }, () => ({ message: 'x', group: '<!-- 1 -->Fixes' })) });
const messages = (r) => r.commits.map((c) => c.message);
const LINE = 'Index v2027.01.01.1: 8.2 million decisions from 1658 to 2026, with CourtListener\'s export of 2026-12-31';

// Tags oldest first, each with its snapshot; `tree` is the checkout's.
function repo(tags, tree) {
  const names = Object.keys(tags);
  return {
    snapshotAt: (tag) => (tag === null ? tree : tags[tag]),
    previousTag: (tag) => (tag === null ? names.at(-1) : names[names.indexOf(tag) - 1]) ?? null,
  };
}

test('the note says which index, how many decisions and how recent', () => {
  assert.equal(indexNote(NEW), LINE);
});

describe('withIndexNotes', () => {
  const tags = { 'v2027.01.02.1': OLD, 'v2027.02.01.1': NEW, 'v2027.02.02.1': NEW };

  test('a release that moved to another index gets the line, and the next one doesn\'t', () => {
    const out = withIndexNotes([release('v2027.02.02.1', 1), release('v2027.02.01.1', 2), release('v2027.01.02.1', 1)], { ...repo(tags, NEW), pending: false });
    assert.deepEqual(out.map(messages), [['x'], [LINE, 'x', 'x'], ['x']]);
    assert.equal(out[1].commits[0].group, '<!-- 0 -->Data');
  });

  test('releases from before this have their notes as published', () => {
    const before = { 'v2026.11.05.1': OLD, 'v2027.01.02.1': NEW };
    const out = withIndexNotes([release('v2027.01.02.1', 1)], { ...repo(before, NEW), pending: false });
    assert.deepEqual(out.map(messages), [['x']]);
  });

  test('the checkout\'s figures count for the unreleased entry, with a commit or without one', () => {
    const only = { 'v2027.01.02.1': OLD };
    for (const [ctx, tag] of [[[release('v2027.02.01.1', 1)], 'v2027.02.01.1'], [[release(null, 1)], null]]) {
      const out = withIndexNotes(ctx, { ...repo(only, NEW), pending: true, tag });
      assert.deepEqual(out.map(messages), [[LINE, 'x']]);
    }
    // git-cliff lists no unreleased entry when no commit touched the site since the tag.
    const out = withIndexNotes([release('v2027.01.02.1', 1)], { ...repo(only, NEW), pending: true, tag: 'v2027.02.01.1', now: 1_800_000_000 });
    assert.deepEqual(out.map((r) => r.version), ['v2027.02.01.1', 'v2027.01.02.1']);
    assert.deepEqual(messages(out[0]), [LINE]);
    assert.equal(out[0].timestamp, 1_800_000_000);
  });

  test('a data-only release git-cliff leaves out of the full changelog is put back in its place', () => {
    const many = { 'v2027.01.02.1': OLD, 'v2027.02.01.1': NEW, 'v2027.02.02.1': NEW, 'v2027.02.03.1': OLD };
    const ctx = [release('v2027.02.02.1', 1), release('v2027.01.02.1', 1)];
    const releases = [{ version: 'v2027.01.02.1', timestamp: 1 }, { version: 'v2027.02.01.1', timestamp: 2 }, { version: 'v2027.02.02.1', timestamp: 3 }, { version: 'v2027.02.03.1', timestamp: 4 }];
    const out = withIndexNotes(ctx, { ...repo(many, OLD), pending: true, releases });
    assert.deepEqual(out.map((r) => [r.version, r.commits.length]), [['v2027.02.03.1', 1], ['v2027.02.02.1', 1], ['v2027.02.01.1', 1], ['v2027.01.02.1', 1]]);
    assert.equal(out[2].timestamp, 2);
  });

  test('nothing is added when the figures haven\'t moved', () => {
    const ctx = [release('v2027.01.02.1', 1)];
    assert.deepEqual(withIndexNotes(ctx, { ...repo({ 'v2027.01.02.1': OLD }, OLD), pending: true, tag: null }), ctx);
    assert.deepEqual(withIndexNotes([], { ...repo({ 'v2027.01.02.1': OLD }, OLD), pending: true, tag: null }), []);
  });
});

test('splitArgs keeps what selects commits apart from what renders them', () => {
  assert.deepEqual(splitArgs(['--unreleased', '--tag', 'v1', '--strip', 'all']), { select: ['--unreleased', '--tag', 'v1'], render: ['--strip', 'all'], context: false, range: false, tag: 'v1' });
  assert.deepEqual(splitArgs(['--unreleased', '--context']), { select: ['--unreleased'], render: [], context: true, range: false, tag: null });
  assert.deepEqual(splitArgs(['a..v1', '--output', 'CHANGELOG.md']), { select: ['a..v1'], render: ['--output', 'CHANGELOG.md'], context: false, range: true, tag: null });
});

test('/updates and the feed can read the line', () => {
  const [r] = parseChangelog(`## v2027.02.01.1 - 2027-02-01\n\n### Data\n\n- ${LINE}\n`);
  assert.deepEqual(r.groups, [{ title: 'Data', items: [LINE], more: 0 }]);
});
