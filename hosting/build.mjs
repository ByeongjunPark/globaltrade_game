import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const fromRoot = path => new URL('../' + path, import.meta.url);
await mkdir(fromRoot('dist/server'), { recursive: true });
await mkdir(fromRoot('dist/.openai'), { recursive: true });
await mkdir(fromRoot('dist/migrations'), { recursive: true });
const sources = await Promise.all(['rules.js', 'game.js', 'hosting/worker.js'].map(file => readFile(fromRoot(file), 'utf8')));
const output = sources.map(source => source.replace(/^import .*?;\n/gm, '')).join('\n');
await writeFile(fromRoot('dist/server/index.js'), output);
await copyFile(fromRoot('.openai/hosting.json'), fromRoot('dist/.openai/hosting.json'));
await copyFile(fromRoot('hosting/migrations/0000_rooms.sql'), fromRoot('dist/migrations/0000_rooms.sql'));
