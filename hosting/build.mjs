import { mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';

const fromRoot = path => new URL('../' + path, import.meta.url);
await rm(fromRoot('dist'), { recursive: true, force: true });
await mkdir(fromRoot('dist/server'), { recursive: true });
await mkdir(fromRoot('dist/.openai'), { recursive: true });
const sources = await Promise.all(['rules.js', 'game.js', 'hosting/worker.js'].map(file => readFile(fromRoot(file), 'utf8')));
const output = sources.map(source => source.replace(/^import .*?;\n/gm, '')).join('\n');
await writeFile(fromRoot('dist/server/index.js'), output);
await copyFile(fromRoot('.openai/hosting.json'), fromRoot('dist/.openai/hosting.json'));
