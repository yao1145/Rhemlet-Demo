import assert from 'node:assert/strict';
import { mkdtemp, unlink, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureDirectory, loadReaderFixtures, readerStoragePrefix } from './reader-fixtures.mjs';

test('old scripts still request all private fixtures; explicit new options take priority', () => {
  assert.equal(fixtureDirectory({RMD_FIXTURES: 'old'}), 'old');
  assert.equal(fixtureDirectory({RMD_FIXTURES: 'old', RHM_FIXTURES: 'new'}), 'new');
  assert.equal(fixtureDirectory({}), undefined);
});

test('read a mixed directory, prefer the new filename, and fail on missing requested input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rhemlet-reader-'));
  const files = ['Long doc.reactive.md', 'Long md.rmd', 'Long md.reactive.md', 'Multi conponents.rmd'];
  try {
    await Promise.all(files.map(name => writeFile(join(dir, name), name)));
    const rows = await loadReaderFixtures(dir);
    assert.deepEqual(rows.map(r => r.source), [files[0], files[1], files[3]]);
    await unlink(join(dir, files[3]));
    await assert.rejects(loadReaderFixtures(dir), /Missing Multi conponents/);
    assert.deepEqual(await loadReaderFixtures(undefined), []);
  } finally {
    await Promise.all(files.map(name => unlink(join(dir, name)).catch(e => { if (e.code !== 'ENOENT') throw e; })));
    await rmdir(dir);
  }
});

test('seed each build with its own saved-draft namespace', () => {
  assert.equal(readerStoragePrefix('<body class="app reactive-md-theme">'), 'reactive-md');
  assert.equal(readerStoragePrefix('<body class="rhemlet-theme">'), 'rhemlet');
  assert.throws(() => readerStoragePrefix('<body class="other">'), /Cannot identify/);
});
