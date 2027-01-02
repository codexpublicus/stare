// The collection's figures as a public file, https://stare.pub/collection.json (#378):
// what src/pages/collection.json.js writes from src/data/collection.json. The Rust tests in
// crates/stare-site/tests/agent_files.rs validate the fixture below against the published
// schema; web/e2e/agents.spec.js checks the deployed file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { noScansCount } from '../public/js/scans.js';
import { collection } from '../src/lib/collection.js';
import { publicCollection } from '../src/lib/collection-public.js';
import { collectionFromIndex } from '../src/lib/collection-read.js';
import { CC_BY_NC_ND, SOURCE } from '../src/lib/license.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const fixture = (name) => json(`./fixtures/collection/${name}.json`);

describe('collection.json', () => {
  test('is the fixture the schema test validates, for the fixture index build', () => {
    const c = collectionFromIndex({ manifest: fixture('manifest'), report: fixture('report'), facets: fixture('facets') });
    assert.deepEqual(publicCollection(c), fixture('public'));
  });

  test('gives the figures the pages use', () => {
    const c = publicCollection(collection);
    assert.equal(c.$schema, 'https://stare.pub/schemas/collection.v1.schema.json');
    assert.equal(c.format, 1);
    assert.deepEqual(c.license, { ...CC_BY_NC_ND, source: SOURCE });
    for (const key of ['index_version', 'index_generated_at', 'decisions', 'first_year', 'last_year']) assert.equal(c[key], collection[key], key);
    assert.deepEqual(Object.keys(c.sources), collection.sources);
    assert.equal(c.sources.cap.volumes_without_scans, noScansCount());
    assert.equal(Object.values(c.sources).reduce((n, s) => n + s.decisions, 0), c.decisions);
  });

  test('fails on a source it has no entry for, or sources that don\'t add up', () => {
    assert.throws(() => publicCollection({ ...collection, sources: [...collection.sources, 'nowhere'] }), /nowhere/);
    assert.throws(() => publicCollection({ ...collection, decisions: collection.decisions + 1 }), /add up/);
  });

  test('the schema describes every field, and is published at its $id', () => {
    const schema = json('../../schemas/collection.v1.schema.json');
    assert.equal(schema.$id, 'https://stare.pub/schemas/collection.v1.schema.json');
    const c = publicCollection(collection);
    assert.deepEqual(Object.keys(schema.properties).sort(), Object.keys(c).sort());
    for (const [id, source] of Object.entries(c.sources)) {
      const described = schema.properties.sources.properties[id].properties;
      for (const key of Object.keys(source)) assert.ok(described[key]?.description, `sources.${id}.${key}`);
    }
  });

  test('llms.txt, /data and openapi.json point at it, and any origin may read it', () => {
    for (const path of ['../public/llms.txt', '../src/pages/data.astro']) assert.ok(read(path).includes('collection.json'), path);
    const doc = json('../public/openapi.json');
    const get = doc.paths['/collection.json']?.get;
    assert.equal(get?.operationId, 'getCollection');
    assert.equal(get.responses['200'].content['application/json'].schema.$ref, 'https://stare.pub/schemas/collection.v1.schema.json');
    assert.match(read('../public/_headers'), /^\/collection\.json\n {2}Access-Control-Allow-Origin: \*$/m);
  });

  const dist = new URL('../dist/collection.json', import.meta.url);
  test('the build writes it', { skip: !existsSync(dist) && !process.env.STARE_REQUIRE_DIST && 'no web/dist; run the site build first' }, () => {
    assert.deepEqual(JSON.parse(readFileSync(dist, 'utf8')), publicCollection(collection));
  });
});
