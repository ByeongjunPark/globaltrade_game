import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../hosting/worker.js';
import { productionFrontier } from '../public/frontier.js';

test('frontier respects individual worker time and a shared stock cap', () => {
  const points = productionFrontier({
    workers: 2, seconds: 90, xTime: 30, yTime: 50,
    xInput: ['ore', 1], yInput: ['ore', 1], stock: { ore: 3 },
  });
  assert.deepEqual(points, [[0, 2], [1, 2], [2, 1], [3, 0]]);
});

test('hosted API allows Pages requests and persists classroom state', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(await readFile(new URL('../hosting/migrations/0000_rooms.sql', import.meta.url), 'utf8'));
  const env = { DB: { prepare: sql => {
    const statement = db.prepare(sql);
    const bind = (...args) => ({
      run: () => ({ meta: { changes: statement.run(...args).changes } }),
      first: () => statement.get(...args),
      all: () => statement.all(...args),
    });
    return { ...bind(), bind };
  } } };
  const origin = 'https://byeongjunpark.github.io';
  const call = (path, options = {}) => worker.fetch(new Request('https://api.example.com' + path, {
    ...options, headers: { Origin: origin, ...options.headers },
  }), env);
  const preflight = await call('/api/rooms', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  const room = await (await call('/api/rooms', { method: 'POST', body: JSON.stringify({ size: 18, minutes: 5 }) })).json();
  assert.match(room.code, /^\d{6}$/);
  const state = await call('/api/rooms/' + room.code, { headers: { Authorization: 'Bearer ' + room.token } });
  assert.equal((await state.json()).phase, 'waiting');
  db.close();
});
