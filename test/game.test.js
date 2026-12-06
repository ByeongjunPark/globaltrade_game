import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baseline, baselinePlan, capacity, countries, currentRules, portRules, quote, settle } from '../rules.js';

test('headcount plans allocate every student exactly once', () => {
  for (let size = 18; size <= 24; size++) {
    const seats = Object.keys(countries).map(country => capacity(size, country));
    assert.equal(seats.reduce((sum, seats) => sum + seats, 0), size);
    assert.ok(new Set(seats).size > 1);
  }
});

test('midpoint settlement uses exact whole goods and rejects unworkable offers', () => {
  assert.deepEqual(settle(quote('0.75'), quote('1.25'), 6, 6, 4, 3), { rate: 1, give: 3, take: 3 });
  assert.deepEqual(settle(quote('1.25'), quote('1.75'), 10, 15, 10, 10, true), { rate: 1.5, give: 2, take: 3 });
  assert.deepEqual(settle(quote('1'), quote('1.4'), 6, 6, 6, 6), { rate: 1.2, give: 5, take: 6 });
  assert.equal(settle(quote(1.25), quote(1), 10, 10, 10, 10).reason, '제안 범위가 겹치지 않음');
  assert.equal(settle(quote(1.01), quote(1.02), 7, 7, 7, 7).giveUnit, 200);
  assert.equal(quote('1.001'), null);
});

test('self-production baseline respects worker time, raw materials and orders', () => {
  assert.equal(baseline('br', 1, 114), 0);
  assert.equal(baseline('br', 1, 115), 5);
  assert.equal(baseline('br', 2, 65), 5);
  assert.equal(baseline('br', 4, 35 * 60), 75);
  assert.deepEqual(baselinePlan('br', 1, 28, currentRules), { score: 25, living: 5, tech: 0 });
  assert.deepEqual(baselinePlan('br', 1, 27, currentRules), { score: 0, living: 0, tech: 0 });
  assert.equal(currentRules.orders.tech.limit, 50);
  assert.deepEqual(baselinePlan('br', 1, 28, portRules), { score: 250, living: 50, tech: 0 });
  assert.equal(portRules.orders.tech.limit, 500);
});

test('HTTP play keeps workers distinct and prohibits raw material deals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'trade-test-'));
  const port = 19000 + Math.floor(Math.random() * 10000);
  const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), TRADE_DATA_DIR: dir, TRADE_TEACHER_PASSWORD: 'local-test-password' } });
  const url = 'http://localhost:' + port;
  async function request(path, data, token) {
    const response = await fetch(url + '/api/rooms' + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    return { status: response.status, data: await response.json() };
  }
  try {
    for (let tries = 0; tries < 30; tries++) {
      try { await fetch(url); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 50)); }
    }
    const create = { size: 18, minutes: 5, grade: 2, className: '3반' };
    assert.equal((await request('', create)).status, 401);
    assert.equal((await request('/teacher-unlock', { password: 'incorrect' })).status, 401);
    const { data: verified } = await request('/teacher-unlock', { password: 'local-test-password' });
    assert.ok(verified.ticket);
    assert.equal((await request('', { ...create, teacherTicket: verified.ticket.replace(/.$/, c => c === 'a' ? 'b' : 'a') })).status, 401);
    assert.equal((await request('', { ...create, className: ' ', teacherTicket: verified.ticket })).status, 400);
    const { data: teacher } = await request('', { ...create, teacherTicket: verified.ticket });
    const path = '/' + teacher.code;
    assert.deepEqual((await request(path + '/join')).data.classroom, { grade: 2, name: '3반' });
    const joinTeam = async (country, name) => (await request(path + '/join', { country, name })).data.token;
    const [br1, br2] = await Promise.all([joinTeam('br', 'B1'), joinTeam('br', 'B2'), joinTeam('jp', 'J1'), joinTeam('cl', 'C1')]);
    const action = (role, data) => request(path + '/action', data, role);
    assert.equal((await action(teacher.token, { action: 'start' })).data.teams.br.workers, 2);
    assert.equal((await action(br1, { action: 'produce', product: 'food' })).status, 200);
    assert.equal((await action(br1, { action: 'produce', product: 'fabric' })).status, 409);
    assert.equal((await action(br2, { action: 'produce', product: 'fabric' })).data.teams.br.busy, 2);
    const offer = await action(br1, { action: 'offer', buyer: 'jp', give: 'cotton', take: 'ore', rate: '0.75', limit: 1 });
    assert.equal(offer.status, 400);
    assert.match(offer.data.error, /완제품/);
    assert.equal((await action(teacher.token, { action: 'close' })).data.phase, 'closed');
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
