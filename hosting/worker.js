import { gameApi } from '../game.js';

function d1Store(db) {
  return {
    async insert(room) {
      const change = await db.prepare('INSERT OR IGNORE INTO rooms(code, version, state) VALUES(?, 0, ?)')
        .bind(room.code, JSON.stringify(room)).run();
      return change.meta.changes === 1;
    },
    async read(code) {
      const found = await db.prepare('SELECT version, state FROM rooms WHERE code = ?').bind(code).first();
      return found ? { version: found.version, room: JSON.parse(found.state) } : undefined;
    },
    async replace(room, version) {
      const change = await db.prepare('UPDATE rooms SET state = ?, version = version + 1 WHERE code = ? AND version = ?')
        .bind(JSON.stringify(room), room.code, version).run();
      return change.meta.changes === 1;
    },
  };
}

export default {
  async fetch(request, env) {
    const origin = 'https://byeongjunpark.github.io';
    if (!env.DB) return Response.json({ error: '게임 저장소를 연결하는 중입니다.' }, { status: 503 });
    if (request.method === 'GET' && new URL(request.url).pathname === '/api/health') {
      await env.DB.prepare('SELECT 1 FROM rooms LIMIT 1').all();
    }
    return gameApi(request, d1Store(env.DB), origin);
  },
};
