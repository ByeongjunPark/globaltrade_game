import { gameApi } from '../game.js';

function roomStore(bucket) {
  const keyFor = code => 'rooms/' + code + '.json';
  const write = (room, condition) => bucket.put(keyFor(room.code), JSON.stringify({
    room, revision: crypto.randomUUID(),
  }), {
    onlyIf: new Headers(condition),
    httpMetadata: { contentType: 'application/json' },
  });
  return {
    async insert(room) { return Boolean(await write(room, { 'If-None-Match': '*' })); },
    async read(code) {
      const object = await bucket.get(keyFor(code));
      if (!object) return undefined;
      return { room: (await object.json()).room, version: object.httpEtag };
    },
    async replace(room, version) { return Boolean(await write(room, { 'If-Match': version })); },
  };
}

export default {
  async fetch(request, env) {
    const origin = 'https://byeongjunpark.github.io';
    if (!env.ROOMS) return Response.json({ error: '게임 저장소를 연결하는 중입니다.' }, { status: 503 });
    if (request.method === 'GET' && new URL(request.url).pathname === '/api/health') {
      await env.ROOMS.head('health');
    }
    return gameApi(request, roomStore(env.ROOMS), origin, env.TRADE_TEACHER_PASSWORD);
  },
};
