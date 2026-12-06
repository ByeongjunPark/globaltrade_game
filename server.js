import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gameApi } from './game.js';

const directory = process.env.TRADE_DATA_DIR || 'data';
mkdirSync(directory, { recursive: true });
const dataPath = join(directory, 'rooms.json');
let records = {};
try {
  const saved = JSON.parse(readFileSync(dataPath, 'utf8'));
  records = Object.fromEntries(Object.entries(saved).map(([code, entry]) => [
    code, entry.room ? entry : { room: entry, version: 0 },
  ]));
} catch (error) { if (error.code !== 'ENOENT') throw error; }

function save() {
  writeFileSync(dataPath + '.tmp', JSON.stringify(records), { mode: 0o600 });
  renameSync(dataPath + '.tmp', dataPath);
}
const store = {
  insert(room) {
    if (Object.hasOwn(records, room.code)) return false;
    records[room.code] = { room, version: 0 };
    save();
    return true;
  },
  read(code) { return structuredClone(records[code]); },
  replace(room, version) {
    if (records[room.code]?.version !== version) return false;
    records[room.code] = { room, version: version + 1 };
    save();
    return true;
  },
};
const assets = {
  '/': ['../index.html', 'text/html'],
  '/teacher/': ['../teacher/index.html', 'text/html'],
  '/public/style.css': ['style.css', 'text/css'],
  '/rules.js': ['../rules.js', 'text/javascript'],
  '/public/industrial-districts.webp': ['industrial-districts.webp', 'image/webp'],
  '/public/world-map.js': ['world-map.js', 'text/javascript'],
  '/public/frontier.js': ['frontier.js', 'text/javascript'],
  '/public/app.js': ['app.js', 'text/javascript'],
};
const server = createServer(async (incoming, response) => {
  try {
    const url = new URL(incoming.url, 'http://localhost');
    if (url.pathname === '/teacher') return response.writeHead(308, { Location: '/teacher/' }).end();
    const asset = assets[url.pathname];
    if (incoming.method === 'GET' && asset && Array.isArray(asset)) {
      const [file, type] = asset;
      const contents = readFileSync(new URL('./public/' + file, import.meta.url));
      response.writeHead(200, { 'Content-Type': type.startsWith('image/') ? type : type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      return response.end(contents);
    }
    const request = new Request(url, {
      method: incoming.method,
      headers: incoming.headers,
      ...(incoming.method === 'POST' ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    });
    const result = await gameApi(request, store, process.env.TRADE_WEB_ORIGIN, process.env.TRADE_TEACHER_PASSWORD);
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
});
server.listen(Number(process.env.PORT || 3000), '0.0.0.0');
