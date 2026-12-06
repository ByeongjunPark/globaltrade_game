import { goods, products, values, countries, inputs, currentRules, originalRules, portRules, capacity, makeInventory, secondsFor, quote, settle, baselinePlan } from './rules.js';

const token = () => [...crypto.getRandomValues(new Uint8Array(24))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const emptyProduction = () => Object.fromEntries(products.map(product => [product, 0]));
const textEncoder = new TextEncoder();
const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
};
const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async text => hex(await crypto.subtle.digest('SHA-256', textEncoder.encode(text)));
async function teacherSignature(secret, message) {
  const key = await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, textEncoder.encode(message)));
}
async function checkTeacherTicket(secret, ticket) {
  if (!secret || typeof ticket !== 'string') return false;
  const parts = /^(\d{13})\.([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(ticket);
  return Boolean(parts && Number(parts[1]) > Date.now() && sameBytes(parts[3], await teacherSignature(secret, parts[1] + '.' + parts[2])));
}
const roomRules = room => room.expandedPort ? portRules : room.factory ? currentRules : originalRules;
const own = (object, key) => Object.hasOwn(object, key);
function requireThat(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function event(room, text) {
  room.events.unshift({ time: Date.now(), text });
  room.events.length = Math.min(room.events.length, 80);
}
function closeMarket(room, seconds) {
  room.phase = 'closed';
  room.playSeconds = seconds;
  for (const player of Object.values(room.players)) player.job = null;
  for (const trade of room.trades) {
    if (!['pending', 'confirming'].includes(trade.status)) continue;
    trade.status = 'cancelled';
    trade.reason = '시장 마감';
  }
  event(room, '시장이 마감됐습니다.');
}
function tick(room, now = Date.now()) {
  if (room.phase !== 'open') return;
  let changed = false;
  const { countries, batchSize, resourcePack = 1 } = roomRules(room);
  const elapsed = Math.max(0, Math.floor((Math.min(now, room.ends) - room.started) / 1000));
  for (const [id, team] of Object.entries(room.teams)) {
    for (const [resource, interval] of Object.entries(countries[id].rates)) {
      const generated = Math.floor(elapsed / interval);
      const previous = team.generated?.[resource] || 0;
      if (generated <= previous) continue;
      team.generated ??= {};
      team.generated[resource] = generated;
      team.stock[resource] += resourcePack * (generated - previous);
      changed = true;
    }
  }
  for (const player of Object.values(room.players)) {
    if (!player.job || player.job.finish > Math.min(now, room.ends)) continue;
    const product = player.job.product;
    room.teams[player.country].stock[product] += batchSize;
    player.produced ??= emptyProduction();
    player.produced[product] += batchSize;
    player.job = null;
    changed = true;
  }
  if (now >= room.ends) {
    closeMarket(room, room.minutes * 60);
    changed = true;
  }
  return changed;
}
function publicTrade(trade, country, teacher) {
  const { minimum, sellerLimit, buyerLimit, ...publicFields } = trade;
  return {
    ...publicFields,
    minimum: trade.status !== 'pending' || teacher || country === trade.seller ? minimum : null,
    sellerLimit: teacher || country === trade.seller ? sellerLimit : null,
    buyerLimit: teacher || country === trade.buyer ? buyerLimit : null,
  };
}
function view(room, actor) {
  const teacher = Boolean(actor.teacher);
  const rules = roomRules(room);
  const { countries, orders, batchSize, resourcePack = 1 } = rules;
  const recipeInputs = Object.fromEntries(Object.entries(inputs).map(([id, [item, amount]]) => [id, [item, amount * resourcePack]]));
  const teams = Object.fromEntries(Object.entries(room.teams).map(([id, team]) => {
    const workers = Object.values(room.players).filter(player => player.country === id);
    const fulfilled = room.autoAppraise ? possibleSets(team, orders) : team.fulfilled;
    const score = setValue(fulfilled, orders);
    const benchmark = room.phase === 'closed' ? baselinePlan(id, workers.length, room.playSeconds, rules) : null;
    const produced = emptyProduction();
    for (const worker of workers) for (const product of products) produced[product] += worker.produced?.[product] || 0;
    return [id, {
      produced, seats: capacity(room.size, id), workers: workers.length, busy: workers.filter(player => player.job).length,
      stock: teacher || actor.country === id ? team.stock : null,
      fulfilled, score, benchmark, baseline: benchmark?.score ?? null,
      gain: benchmark ? score - benchmark.score : null,
      negotiations: teacher ? { settled: room.trades.filter(trade => trade.status === 'settled' && [trade.seller, trade.buyer].includes(id)).length } : undefined,
    }];
  }));
  return {
    code: room.code, classroom: room.classroom, phase: room.phase, started: room.started, ends: room.ends, size: room.size, minutes: room.minutes, now: Date.now(),
    me: teacher ? { teacher: true } : { country: actor.country, name: actor.name, job: actor.job, produced: actor.produced || emptyProduction() },
    teams, countries, goods, products, values, inputs: recipeInputs, orders, batchSize, resourcePack, autoAppraise: Boolean(room.autoAppraise), events: room.events,
    trades: room.trades.filter(trade => teacher || [trade.seller, trade.buyer].includes(actor.country))
      .slice(-50).reverse().map(trade => publicTrade(trade, actor.country, teacher)),
  };
}
async function body(request) {
  const raw = await request.text();
  requireThat(raw.length <= 16_384, '요청이 너무 큽니다.', 413);
  try {
    const parsed = JSON.parse(raw || '{}');
    requireThat(parsed && typeof parsed === 'object' && !Array.isArray(parsed), '잘못된 요청입니다.');
    return parsed;
  } catch { throw Object.assign(new Error('잘못된 요청입니다.'), { status: 400 }); }
}
function makeRoom(size, minutes, classroom) {
  const number = crypto.getRandomValues(new Uint32Array(1))[0];
  return {
    code: String(100000 + number % 900000), size, minutes, classroom, factory: true, expandedPort: true, autoAppraise: true, phase: 'waiting',
    teacher: token(), players: {}, trades: [], events: [],
    teams: Object.fromEntries(Object.entries(portRules.countries).map(([id, country]) => [id, {
      stock: makeInventory(country), fulfilled: { living: 0, tech: 0 },
    }])),
  };
}
function authenticate(room, request) {
  const key = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (key === room.teacher) return { teacher: true };
  requireThat(own(room.players, key), '입장 정보를 다시 확인하세요.', 401);
  return room.players[key];
}
function possibleSets(team, orders) {
  return Object.fromEntries(Object.entries(orders).map(([name, order]) => [
    name, Math.min(order.limit - team.fulfilled[name], ...order.items.map(item => team.stock[item])),
  ]));
}
function setValue(sets, orders) {
  return Object.entries(sets).reduce((sum, [name, amount]) => sum + amount * orders[name].points, 0);
}
function setCount(sets) {
  return Object.values(sets).reduce((sum, amount) => sum + amount, 0);
}
function fulfillTrade(room, trade) {
  const rules = roomRules(room);
  const { orders, batchSize } = rules;
  const workTime = (country, item) => secondsFor(country, item, rules);
  const seller = room.teams[trade.seller].stock;
  const stock = room.teams[trade.buyer].stock;
  trade.status = 'settled';
  const sellerTeam = room.teams[trade.seller];
  const buyerTeam = room.teams[trade.buyer];
  const beforeSeller = possibleSets(sellerTeam, orders);
  const beforeBuyer = possibleSets(buyerTeam, orders);
  seller[trade.give] -= trade.giveCount;
  stock[trade.give] += trade.giveCount;
  stock[trade.take] -= trade.takeCount;
  seller[trade.take] += trade.takeCount;
  const valueChange = trade.takeCount * values[trade.take] - trade.giveCount * values[trade.give];
  const afterSeller = possibleSets(sellerTeam, orders);
  const afterBuyer = possibleSets(buyerTeam, orders);
  trade.effects = {
    seller: {
      labor: (trade.takeCount * workTime(trade.seller, trade.take) - trade.giveCount * workTime(trade.seller, trade.give)) / batchSize,
      value: valueChange,
      delivery: setCount(afterSeller) - setCount(beforeSeller),
      ...(room.autoAppraise ? { appraisal: setValue(afterSeller, orders) - setValue(beforeSeller, orders) } : {}),
    },
    buyer: {
      labor: (trade.giveCount * workTime(trade.buyer, trade.give) - trade.takeCount * workTime(trade.buyer, trade.take)) / batchSize,
      value: -valueChange,
      delivery: setCount(afterBuyer) - setCount(beforeBuyer),
      ...(room.autoAppraise ? { appraisal: setValue(afterBuyer, orders) - setValue(beforeBuyer, orders) } : {}),
    },
    resourceLimited: trade.resourceLimited,
  };
  event(room, countries[trade.seller].name + ' ↔ ' + countries[trade.buyer].name + ' · ' +
    goods[trade.give] + ' ' + trade.giveCount + ' ↔ ' + goods[trade.take] + ' ' + trade.takeCount);
}

function confirmOrResize(room, trade, player, input) {
  requireThat(trade.status === 'confirming', '양국의 교역비율이 확정된 뒤 수량을 승인할 수 있습니다.', 409);
  requireThat([trade.seller, trade.buyer].includes(player.country), '교역 당사국만 참여할 수 있습니다.', 403);
  requireThat(input.revision === trade.quantityRevision, '상대가 수량을 바꿨습니다. 새 수량을 확인해 주세요.', 409);
  const seller = room.teams[trade.seller].stock;
  const buyer = room.teams[trade.buyer].stock;
  if (input.action === 'resize') {
    const { bundles } = input;
    requireThat(Number.isInteger(bundles) && bundles > 0, '묶음 수를 1 이상 입력해 주세요.');
    const gives = bundles * trade.giveUnit;
    const takes = bundles * trade.takeUnit;
    requireThat(gives <= Math.min(seller[trade.give], trade.sellerLimit, trade.buyerLimit) &&
      takes <= buyer[trade.take], '양쪽 재고 또는 제안한 수량 한도를 넘습니다.', 409);
    trade.giveCount = gives;
    trade.takeCount = takes;
    trade.sellerConfirmed = false;
    trade.buyerConfirmed = false;
    trade.quantityRevision++;
    return;
  }
  const confirmation = trade.seller === player.country ? 'sellerConfirmed' : 'buyerConfirmed';
  requireThat(!trade[confirmation], '우리 나라는 이미 이 수량을 승인했습니다.', 409);
  if (seller[trade.give] < trade.giveCount || buyer[trade.take] < trade.takeCount) {
    trade.status = 'failed';
    trade.reason = '재고가 바뀌어 합의한 수량을 교환할 수 없습니다.';
    return;
  }
  trade[confirmation] = true;
  if (trade.sellerConfirmed && trade.buyerConfirmed) fulfillTrade(room, trade);
}
function tradeAction(room, player, input) {
  const stock = room.teams[player.country].stock;
  const rules = roomRules(room);
  const { resourcePack = 1, batchSize } = rules;
  const workTime = (country, item) => secondsFor(country, item, rules);
  if (input.action === 'offer') {
    const { buyer, give, take, limit } = input;
    const minimum = quote(input.rate);
    requireThat(own(countries, buyer) && buyer !== player.country, '상대국을 선택하세요.');
    requireThat(products.includes(give) && products.includes(take) && give !== take, '서로 다른 완제품 두 가지를 선택하세요.');
    const sellerAuto = limit == null;
    const sellerLimit = sellerAuto ? stock[give] : limit;
    requireThat(minimum && Number.isInteger(sellerLimit) && sellerLimit > 0 && sellerLimit <= stock[give], '교역비율과 내 수출 재고를 확인하세요.');
    requireThat(room.trades.filter(item => ['pending', 'confirming'].includes(item.status) && item.seller === player.country).length < 24, '보낸 제안에 대한 응답을 기다려 주세요.');
    room.trades.push({
      id: token().slice(0, 16), seller: player.country, buyer, give, take, minimum,
      sellerLimit, sellerAuto, status: 'pending',
    });
    return;
  }
  const trade = room.trades.find(item => item.id === input.id);
  requireThat(trade && ['pending', 'confirming'].includes(trade.status), '이미 종료된 협상입니다.', 409);
  requireThat(products.includes(trade.give) && products.includes(trade.take), '현재 시장에서는 완제품만 교역할 수 있습니다.', 409);
  if (input.action === 'confirm' || input.action === 'resize') return confirmOrResize(room, trade, player, input);
  if (input.action === 'cancel') {
    requireThat(trade.seller === player.country, '이 제안을 취소할 권한이 없습니다.', 403);
    trade.status = 'cancelled';
    return;
  }
  requireThat(trade.buyer === player.country, '상대국만 응답할 수 있습니다.', 403);
  if (input.action === 'decline') {
    trade.status = 'failed';
    trade.reason = '상대국이 제안을 거절함';
    return;
  }
  requireThat(trade.status === 'pending', '양국의 교역비율은 이미 확정됐습니다.', 409);
  const maximum = quote(input.rate);
  const buyerAuto = input.limit == null;
  requireThat(maximum && (buyerAuto || (Number.isInteger(input.limit) && input.limit > 0 && input.limit <= 100)), '최대 비율과 수입 상한을 확인하세요.');
  const seller = room.teams[trade.seller].stock;
  const result = settle(trade.minimum, maximum, seller[trade.give], stock[trade.take], trade.sellerLimit,
    buyerAuto ? trade.sellerLimit : input.limit, room.autoAppraise || trade.sellerAuto || buyerAuto);
  trade.maximum = maximum;
  trade.rate = result.rate;
  const remaining = (room.ends - Date.now()) / 1000;
  const canProduce = (country, inventory, item) => {
    if (!products.includes(item)) return false;
    const [resource, amount] = inputs[item];
    return inventory[resource] >= amount * resourcePack && remaining >= workTime(country, item);
  };
  const bothCanProduce = [trade.give, trade.take].every(item =>
    canProduce(trade.seller, seller, item) && canProduce(trade.buyer, stock, item));
  if (!result.reason && bothCanProduce) {
    const gainForSeller = result.take * workTime(trade.seller, trade.take) > result.give * workTime(trade.seller, trade.give);
    const gainForBuyer = result.take * workTime(trade.buyer, trade.take) < result.give * workTime(trade.buyer, trade.give);
    if (!gainForSeller || !gainForBuyer) result.reason = '양국 모두의 기회비용 이익 조건을 충족하지 않음';
  }
  if (result.reason) {
    trade.status = 'failed';
    trade.reason = result.reason;
    trade.giveUnit = result.giveUnit;
    trade.takeUnit = result.takeUnit;
    return;
  }
  trade.giveCount = result.give;
  trade.takeCount = result.take;
  trade.resourceLimited = !bothCanProduce;
  if (room.autoAppraise) {
    trade.status = 'confirming';
    trade.giveUnit = result.give;
    trade.takeUnit = result.take;
    trade.buyerLimit = buyerAuto ? trade.sellerLimit : input.limit;
    const desired = Math.max(1, Math.floor(batchSize / trade.giveUnit));
    const available = Math.min(Math.floor(Math.min(seller[trade.give], trade.sellerLimit, trade.buyerLimit) / trade.giveUnit),
      Math.floor(stock[trade.take] / trade.takeUnit));
    const suggested = Math.min(available, desired);
    trade.giveCount = suggested * trade.giveUnit;
    trade.takeCount = suggested * trade.takeUnit;
    trade.sellerConfirmed = false;
    trade.buyerConfirmed = false;
    trade.quantityRevision = 1;
  } else fulfillTrade(room, trade);
}
function transact(room, player, input) {
  const now = Date.now();
  requireThat(room.phase === 'open' && now < room.ends, '시장이 열려 있을 때 할 수 있습니다.', 409);
  const team = room.teams[player.country];
  const rules = roomRules(room);
  const { orders, resourcePack = 1 } = rules;
  if (input.action === 'produce') {
    const { product } = input;
    requireThat(products.includes(product), '생산 품목을 선택하세요.');
    requireThat(!player.job, '현재 맡은 작업을 완료해 주세요.', 409);
    const finish = now + secondsFor(player.country, product, rules) * 1000;
    requireThat(finish <= room.ends, '마감 전에 완료할 시간이 부족합니다.');
    const [resource, amount] = inputs[product];
    const count = amount * resourcePack;
    requireThat(team.stock[resource] >= count, '필요한 자원이 부족합니다.', 409);
    team.stock[resource] -= count;
    player.job = { product, finish };
  } else if (input.action === 'deliver') {
    requireThat(!room.autoAppraise, '이 수업에서는 창고의 완제품을 자동 평가합니다.', 409);
    requireThat(own(orders, input.order), '납품 주문을 선택하세요.');
    const order = orders[input.order];
    const quantity = input.quantity === undefined ? 1 : Number(input.quantity);
    requireThat(Number.isInteger(quantity) && quantity >= 1 &&
      team.fulfilled[input.order] + quantity <= order.limit && order.items.every(item => team.stock[item] >= quantity),
    '납품할 재고 또는 주문 수량이 부족합니다.', 409);
    for (const item of order.items) team.stock[item] -= quantity;
    team.fulfilled[input.order] += quantity;
    event(room, countries[player.country].name + ' · ' + order.name + ' ' + quantity + '건 납품');
  } else {
    requireThat(['offer', 'answer', 'cancel', 'decline', 'confirm', 'resize'].includes(input.action), '알 수 없는 작업입니다.');
    tradeAction(room, player, input);
  }
}

export async function gameApi(request, store, allowedOrigin, teacherPassword) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' });
  const origin = request.headers.get('Origin');
  if (origin === allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    headers.set('Access-Control-Max-Age', '600');
  }
  const send = (value, status = 200) => Response.json(value, { status, headers });
  const path = new URL(request.url).pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: origin === allowedOrigin ? 204 : 403, headers });

  try {
    if (request.method === 'GET' && path === '/api/health') return send({ ready: true });
    if (request.method === 'POST' && path === '/api/rooms/teacher-unlock') {
      requireThat(teacherPassword, '교사 인증이 아직 설정되지 않았습니다.', 503);
      const { password } = await body(request);
      const correct = typeof password === 'string' && password.length <= 256 &&
        sameBytes(await digest(password), await digest(teacherPassword));
      requireThat(correct, '교사 비밀번호를 확인하세요.', 401);
      const message = String(Date.now() + 60 * 60_000) + '.' + token();
      return send({ ticket: message + '.' + await teacherSignature(teacherPassword, message) });
    }
    if (request.method === 'POST' && path === '/api/rooms') {
      const input = await body(request);
      requireThat(await checkTeacherTicket(teacherPassword, input.teacherTicket), '교사 인증을 완료해 주세요.', 401);
      const name = typeof input.className === 'string' ? input.className.trim() : '';
      requireThat([1, 2, 3].includes(input.grade) && name.length >= 1 && name.length <= 24, '학년과 1~24자의 학반명을 입력하세요.');
      const classroom = { grade: input.grade, name };
      requireThat(Number.isInteger(input.size) && input.size >= 18 && input.size <= 24, '참여 인원은 18~24명입니다.');
      requireThat(Number.isInteger(input.minutes) && input.minutes >= 5 && input.minutes <= 50, '시장 운영 시간은 5~50분입니다.');
      for (let i = 0; i < 12; i++) {
        const room = makeRoom(input.size, input.minutes, classroom);
        if (await store.insert(room)) return send({ code: room.code, token: room.teacher });
      }
      return send({ error: '입장 코드를 만들 수 없습니다. 다시 시도해 주세요.' }, 503);
    }
    const match = path.match(/^\/api\/rooms\/(\d{6})(?:\/(join|action))?$/);
    requireThat(match, '해당 입장 코드를 찾을 수 없습니다.', 404);
    const [ , code, route] = match;
    const reading = request.method === 'GET' && route !== 'action';
    requireThat(reading || (request.method === 'POST' && route), '잘못된 요청입니다.', 404);
    const input = reading ? null : await body(request);
    for (let attempt = 0; attempt < 40; attempt++) {
      const record = await store.read(code);
      requireThat(record, '해당 입장 코드를 찾을 수 없습니다.', 404);
      const { room, version } = record;
      const changed = tick(room);
      let result;
      if (reading) {
        if (route === 'join') {
          result = { phase: room.phase, classroom: room.classroom, countries: roomRules(room).countries, seats: Object.fromEntries(Object.keys(countries).map(id => [
            id, capacity(room.size, id) - Object.values(room.players).filter(player => player.country === id).length,
          ])) };
        } else result = view(room, authenticate(room, request));
        if (!changed || await store.replace(room, version)) return send(result);
      } else {
        if (route === 'join') {
          requireThat(room.phase === 'waiting', '입장이 마감됐습니다.', 409);
          requireThat(own(countries, input.country), '국가를 선택하세요.');
          const name = typeof input.name === 'string' ? input.name.trim() : '';
          requireThat(name.length >= 1 && name.length <= 16, '별명은 1~16자로 입력하세요.');
          const sameTeam = Object.values(room.players).filter(player => player.country === input.country);
          requireThat(sameTeam.length < capacity(room.size, input.country), '정원이 찼습니다.', 409);
          requireThat(!sameTeam.some(player => player.name === name), '같은 국가에서 사용 중인 별명입니다.', 409);
          const key = token();
          room.players[key] = { country: input.country, name, job: null };
          result = { code: room.code, token: key };
        } else {
          const actor = authenticate(room, request);
          if (actor.teacher) {
            if (input.action === 'start') {
              requireThat(room.phase === 'waiting' && Object.keys(room.players).length > 0, '입장한 학생을 확인하세요.');
              room.phase = 'open';
              room.started = Date.now();
              room.ends = room.started + room.minutes * 60_000;
              event(room, '세계 무역항이 열렸습니다.');
            } else if (input.action === 'close' && room.phase === 'open') {
              closeMarket(room, Math.floor((Date.now() - room.started) / 1000));
            } else throw Object.assign(new Error('현재 사용할 수 없는 진행 기능입니다.'), { status: 409 });
          } else transact(room, actor, input);
          result = view(room, actor);
        }
        if (await store.replace(room, version)) return send(result);
      }
    }
    return send({ error: '요청이 겹쳤습니다. 다시 시도해 주세요.' }, 503);
  } catch (error) {
    if (!error.status) console.error(error);
    return send({ error: error.status ? error.message : '처리 중 문제가 발생했습니다.' }, error.status || 500);
  }
}
