import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { prepareHostinger } from './prepare.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'liftnotes-hostinger-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of [
    'app.json',
    'index.js',
    'public/manifest.json',
    'public/sw.js',
    'scripts/patch-web.mjs',
    'scripts/offline.test.mjs',
  ]) {
    const target = join(directory, file);
    await mkdir(join(target, '..'), { recursive: true });
    await cp(join(repository, file), target);
  }
  return directory;
}

test('root-hosted build preserves offline integrity, updates, and asset behavior', async (t) => {
  const directory = await fixture(t);
  await prepareHostinger(directory);
  const config = JSON.parse(await readFile(join(directory, 'app.json'), 'utf8'));
  assert.equal(config.expo.experiments.baseUrl, undefined);
  assert.equal(config.expo.web.startUrl, '/');
  const manifest = JSON.parse(await readFile(join(directory, 'public/manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.match(
    await readFile(join(directory, 'index.js'), 'utf8'),
    /register\('\/sw.js', \{ scope: '\/' \}\)/,
  );
  // Exercise real root-hosted cache installation, offline navigation, and updates.
  execFileSync(process.execPath, ['--test', 'scripts/offline.test.mjs'], {
    cwd: directory,
    stdio: 'pipe',
  });
  const original = JSON.parse(await readFile(join(repository, 'app.json'), 'utf8'));
  assert.equal(original.expo.experiments.baseUrl, '/gym-app');
});

test('unexpected source paths stop preparation before changing any files', async (t) => {
  const directory = await fixture(t);
  const configBefore = await readFile(join(directory, 'app.json'), 'utf8');
  const indexBefore = await readFile(join(directory, 'index.js'), 'utf8');
  await writeFile(join(directory, 'public/sw.js'), 'unexpected worker');
  await assert.rejects(prepareHostinger(directory), /Missing expected URL in public\/sw.js/);
  assert.equal(await readFile(join(directory, 'app.json'), 'utf8'), configBefore);
  assert.equal(await readFile(join(directory, 'index.js'), 'utf8'), indexBefore);
});
