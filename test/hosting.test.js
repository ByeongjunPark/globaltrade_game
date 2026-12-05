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
  const objects = new Map();
  const env = { ROOMS: {
    head: async key => objects.get(key) ?? null,
    get: async key => {
      const value = objects.get(key);
      return value ? { httpEtag: value.etag, json: async () => JSON.parse(value.body) } : null;
    },
    put: async (key, body, { onlyIf }) => {
      const current = objects.get(key);
      if (onlyIf.get('If-None-Match') === '*' && current) return null;
      if (onlyIf.has('If-Match') && onlyIf.get('If-Match') !== current?.etag) return null;
      const value = { etag: '"' + crypto.randomUUID() + '"', body };
      objects.set(key, value);
      return value;
    },
  } };
  const origin = 'https://byeongjunpark.github.io';
  const call = (path, options = {}) => worker.fetch(new Request('https://api.example.com' + path, {
    ...options, headers: { Origin: origin, ...options.headers },
  }), env);
  const preflight = await call('/api/rooms', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  const room = await (await call('/api/rooms', { method: 'POST', body: JSON.stringify({ size: 18, minutes: 5 }) })).json();
  assert.match(room.code, /^\d{6}$/);
  const path = '/api/rooms/' + room.code;
  const post = (route, payload, key) => call(path + route, {
    method: 'POST', headers: key ? { Authorization: 'Bearer ' + key } : {},
    body: JSON.stringify(payload),
  });
  const read = key => call(path, { headers: { Authorization: 'Bearer ' + key } }).then(r => r.json());
  assert.equal((await read(room.token)).phase, 'waiting');
  const kr1 = await (await post('/join', { country: 'kr', name: 'K1' })).json();
  const kr2 = await (await post('/join', { country: 'kr', name: 'K2' })).json();
  const jp = await (await post('/join', { country: 'jp', name: 'J1' })).json();
  await post('/action', { action: 'start' }, room.token);
  assert.equal((await post('/action', { action: 'produce', product: 'battery' }, kr1.token)).status, 200);
  assert.equal((await post('/action', { action: 'produce', product: 'battery' }, kr2.token)).status, 200);
  const key = 'rooms/' + room.code + '.json';
  const record = objects.get(key);
  const snapshot = JSON.parse(record.body);
  const fixture = snapshot.room;
  fixture.started -= 380_000;
  fixture.ends += 120_000;
  fixture.players[kr1.token].job.finish = fixture.players[kr2.token].job.finish = Date.now() - 1;
  fixture.teams.jp.stock.chip = 2;
  objects.set(key, { etag: record.etag, body: JSON.stringify(snapshot) });
  const finished = await read(kr1.token);
  assert.equal(finished.me.produced.battery, 1);
  assert.equal(finished.teams.kr.produced.battery, 2);
  assert.equal(finished.teams.kr.stock.battery, 2);
  assert.equal(finished.teams.kr.stock.ore, 6);
  assert.equal((await read(kr2.token)).teams.kr.stock.ore, 6);
  const offer = await (await post('/action', {
    action: 'offer', buyer: 'jp', give: 'battery', take: 'chip', rate: '0.8', limit: 1,
  }, kr1.token)).json();
  const answers = await Promise.all([jp, jp].map(actor => post('/action', {
    action: 'answer', id: offer.trades[0].id, rate: '1.2', limit: 1,
  }, actor.token)));
  assert.deepEqual(answers.map(r => r.status).sort(), [200, 409]);
  const traded = await read(kr1.token);
  assert.deepEqual(traded.trades[0].effects.seller, { labor: 15, value: 2, delivery: 1 });
  assert.deepEqual(traded.trades[0].effects.buyer, { labor: 25, value: -2, delivery: 1 });
  assert.equal(traded.teams.kr.stock.battery, 1);
  assert.equal(traded.teams.kr.stock.chip, 1);
  assert.equal(traded.teams.kr.produced.battery, 2);
});
