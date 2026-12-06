import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../hosting/worker.js';
import { linearFrontier } from '../public/frontier.js';

test('linear frontier keeps opportunity cost constant as workers and allocation change', () => {
  const labor = { batchSize: 5, xTime: 12, yTime: 16 };
  const one = linearFrontier({ workers: 1, ...labor });
  const two = linearFrontier({ workers: 2, ...labor });
  assert.deepEqual(one, { xMax: 25, yMax: 18.75, numerator: 3, denominator: 4 });
  assert.deepEqual(two, { xMax: 50, yMax: 37.5, numerator: 3, denominator: 4 });
  const other = linearFrontier({ workers: 1, batchSize: 5, xTime: 18, yTime: 12 });
  assert.equal(other.numerator / other.denominator, 1.5);
  assert.equal(two.yMax / two.xMax, one.yMax / one.xMax);
});

test('hosted API allows Pages requests and persists classroom state', async () => {
  const objects = new Map();
  const env = { TRADE_TEACHER_PASSWORD: 'worker-test-password', ROOMS: {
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
  const unlock = await call('/api/rooms/teacher-unlock', { method: 'POST', body: JSON.stringify({ password: 'worker-test-password' }) });
  const { ticket } = await unlock.json();
  const room = await (await call('/api/rooms', { method: 'POST', body: JSON.stringify({
    teacherTicket: ticket, grade: 1, className: '실습 1반', size: 18, minutes: 5,
  }) })).json();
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
  fixture.teams.jp.stock.chip = 10;
  objects.set(key, { etag: record.etag, body: JSON.stringify(snapshot) });
  const finished = await read(kr1.token);
  assert.equal(finished.me.produced.battery, 5);
  assert.equal(finished.teams.kr.produced.battery, 10);
  assert.equal(finished.teams.kr.stock.battery, 10);
  assert.equal(finished.teams.kr.stock.ore, 6);
  assert.equal((await read(kr2.token)).teams.kr.stock.ore, 6);
  const offer = await (await post('/action', {
    action: 'offer', buyer: 'jp', give: 'battery', take: 'chip', rate: '0.75', limit: 5,
  }, kr1.token)).json();
  const answers = await Promise.all([jp, jp].map(actor => post('/action', {
    action: 'answer', id: offer.trades[0].id, rate: '1.25', limit: 5,
  }, actor.token)));
  assert.deepEqual(answers.map(r => r.status).sort(), [200, 409]);
  const traded = await read(kr1.token);
  assert.deepEqual(traded.trades[0].effects.seller, { labor: 4, value: 10, delivery: 5 });
  assert.deepEqual(traded.trades[0].effects.buyer, { labor: 6, value: -10, delivery: 5 });
  assert.equal(traded.teams.kr.stock.battery, 5);
  assert.equal(traded.teams.kr.stock.chip, 5);
  assert.equal(traded.teams.kr.produced.battery, 10);
  const delivered = await (await post('/action', { action: 'deliver', order: 'tech', quantity: 5 }, kr2.token)).json();
  assert.equal(delivered.teams.kr.fulfilled.tech, 5);
  assert.equal(delivered.teams.kr.score, 50);
  assert.equal(delivered.teams.kr.stock.battery, 0);
});
