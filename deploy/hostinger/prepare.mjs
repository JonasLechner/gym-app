// Adapt only the Docker build copy. GitHub Pages keeps its /gym-app/ URLs.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function prepareHostinger(directory) {
  const configPath = join(directory, 'app.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  if (config.expo.experiments?.baseUrl !== '/gym-app') {
    throw new Error('Unexpected Expo baseUrl; check the Hostinger build adaptation.');
  }
  const files = [
    'index.js',
    'public/manifest.json',
    'public/sw.js',
    'scripts/patch-web.mjs',
    'scripts/offline.test.mjs',
  ];
  const adapted = await Promise.all(
    files.map(async (file) => {
      const path = join(directory, file);
      const content = await readFile(path, 'utf8');
      if (!content.includes('/gym-app/')) throw new Error(`Missing expected URL in ${file}`);
      return [path, content.replaceAll('/gym-app/', '/')];
    }),
  );
  delete config.expo.experiments.baseUrl;
  config.expo.web.startUrl = '/';
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  for (const [path, content] of adapted) await writeFile(path, content);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Pass the Docker build directory to adapt.');
  await prepareHostinger(resolve(process.argv[2]));
}
