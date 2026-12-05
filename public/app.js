import { productionFrontier } from './frontier.js';

const root = document.querySelector('#app');
const status = document.querySelector('#status');
const notice = document.querySelector('#notice');
const hostedOrigin = document.querySelector('meta[name="trade-api"]')?.content;
const pages = location.hostname.endsWith('.github.io');
const apiOrigin = pages ? hostedOrigin : location.origin;
const prefCode = new URLSearchParams(location.search).get('code') || '';
const cssEscape = CSS.escape;
const teacherEntry = document.body.dataset.entry === 'teacher';
const sessionKey = teacherEntry ? 'trade-teacher-session' : 'trade-session';
let teacherTicket;
let session;
try { session = JSON.parse(sessionStorage.getItem(sessionKey)); } catch { session = null; }
let state;
let tab = 'factory';
let teacherPane = 'overview';
let lobby;
let timer;
let signature;
let pending = false;
let refreshing = false;
let generation = 0;
let clockOffset = 0;

function safe(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function notify(message, error = false) {
  notice.hidden = false;
  notice.textContent = message;
  notice.classList.toggle('error', error);
  clearTimeout(timer);
  timer = setTimeout(() => { notice.hidden = true; }, 3800);
}
async function api(path, payload) {
  if (!apiOrigin) throw new Error('공개 게임 서버를 연결하는 중입니다.');
  const response = await fetch(apiOrigin + '/api/rooms' + path, {
    method: payload ? 'POST' : 'GET',
    headers: { ...(session ? { Authorization: 'Bearer ' + session.token } : {}), ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error('게임 서버에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요.'); }
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
function updateClock() {
  if (state?.ends) {
    const secs = Math.max(0, Math.ceil((state.ends - (Date.now() + clockOffset)) / 1000));
    const countdown = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
    for (const clock of document.querySelectorAll('#clock, [data-market-clock]')) clock.textContent = countdown;
  }
  if (state?.phase === 'open') for (const element of document.querySelectorAll('[data-replenish]')) {
    const { country } = state.me;
    const interval = state.countries[country].rates[element.dataset.replenish];
    const elapsed = Math.max(0, Math.floor((Date.now() + clockOffset - state.started) / 1000));
    element.textContent = '다음 보충 ' + (interval - elapsed % interval) + '초';
  }
  const worker = document.querySelector('#worker-progress');
  if (worker && state?.me.job) {
    const seconds = Math.max(0, Math.ceil((state.me.job.finish - (Date.now() + clockOffset)) / 1000));
    worker.value = worker.max - Math.min(worker.max, seconds);
    document.querySelector('#work-seconds').textContent = seconds + '초 남음';
  }
}
function storeSession(next) {
  generation++;
  teacherPane = 'overview';
  session = next;
  if (next) sessionStorage.setItem(sessionKey, JSON.stringify(next));
  else sessionStorage.removeItem(sessionKey);
}
function classroomLabel(classroom) {
  return classroom && classroom.grade && classroom.name ? classroom.grade + '학년 ' + safe(classroom.name) : '';
}
function landing() {
  document.body.classList.remove('playing');
  status.innerHTML = teacherEntry
    ? '<a class="header-link" href="../">학생 입장 화면</a>'
    : '<a class="header-link" href="./teacher/">교사 화면</a>';
  const teacherForm = teacherTicket ?
    '<form data-form="create" class="stack"><div class="two"><label>학년<select name="grade" aria-label="학년" required><option value="">학년 선택</option>' +
      '<option value="1">1학년</option><option value="2">2학년</option><option value="3">3학년</option></select></label>' +
      '<label>학반명<input name="className" maxlength="24" placeholder="예: 3반" required></label></div>' +
      '<div class="two"><label>참여 학생 수<input type="number" name="size" value="24" min="18" max="24" required></label>' +
      '<label>시장 운영 시간 (분)<input type="number" name="minutes" value="35" min="5" max="50" required></label></div>' +
      '<button class="primary">새 수업 만들기</button></form>' :
    '<form data-form="unlock"><label>교사 비밀번호<input name="password" type="password" maxlength="256" autocomplete="current-password" required></label>' +
      '<button class="primary">교사 인증</button></form>';
  const studentForm = '<form data-form="lookup"><label>수업 코드<input class="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"' +
    ' placeholder="6자리 숫자" required value="' + safe(lobby?.code || prefCode) + '"></label><button class="primary">국가 선택</button></form>' +
    (lobby ? '<form data-form="join">' + (lobby.classroom ? '<span class="pill">' + classroomLabel(lobby.classroom) + '</span>' : '') +
      '<label>내가 맡은 나라<select name="country" aria-label="내가 맡은 나라" required><option value="">국가를 선택하세요</option>' +
      Object.entries(lobby.countries).map(([id, country]) => '<option value="' + id + '"' + (lobby.seats[id] < 1 ? ' disabled' : '') + '>' +
        country.name + ' · ' + lobby.seats[id] + '자리</option>').join('') +
      '</select></label><label>별명<input name="name" maxlength="16" required autocomplete="off"></label><button class="primary">수업에 입장</button></form>' : '');
  root.innerHTML =
    '<section class="hero harbor-hero"><div class="hero-copy"><div class="eyebrow">고등학교 통합사회</div><h1>세계 무역항</h1><p>' +
    (teacherEntry ? '학급의 자유시장을 열고 진행 상황을 확인하세요.' : '공장을 가동하고, 항구에서 거래하세요.') +
    '</p></div>' + harborScene() + '</section>' +
    (pages && !apiOrigin ? '<p class="setup-note section" role="status">게임 서버 연결을 준비하고 있습니다.</p>' : '') +
    '<section class="card stack section entry-card"><h2>' + (teacherEntry ? (teacherTicket ? '수업 만들기' : '교사 인증') : '수업에 입장하기') +
    '</h2>' + (teacherEntry ? teacherForm : studentForm) + '</section>';
}
function metrics(stock) {
  return '<div class="metrics">' + Object.entries(stock).map(([key, value]) =>
    '<span class="metric"><span class="metric-name">' + (state.goods[key] || '농지') +
    (state.values[key] ? '<small>' + state.values[key] + '점</small>' : '') + '</span><strong>' + value + '</strong></span>').join('') + '</div>';
}
function countryCards() {
  return '<div class="grid">' + Object.entries(state.countries).map(([id, country]) => {
    const team = state.teams[id];
    return '<article class="card stack"><div class="split"><div class="row"><span class="tag">' + country.mark +
      '</span><h3>' + country.name + '</h3></div><span class="pill">' + team.workers + '/' + team.seats +
      '명</span></div><p class="muted">' + country.note + '</p>' +
      metrics({ land: country.land, cotton: country.cotton, ore: country.ore }) +
      '<small>자동 보충 · 원면 ' + country.rates.cotton + '초 / 광물 ' + country.rates.ore + '초</small>' +
      '<small>생산시간 · ' + state.products.map((item, index) => state.goods[item] + ' ' + country.seconds[index] + '초').join(' · ') + '</small></article>';
  }).join('') + '</div>';
}
function activity() {
  return '<section class="card stack"><h2>시장 기록</h2>' + (state.events.length ?
    '<ul class="list">' + state.events.slice(0, 9).map(item => '<li>' + safe(item.text) + '</li>').join('') + '</ul>' :
    '<p class="muted">기록된 거래와 납품이 없습니다.</p>') + '</section>';
}
function scoreboard() {
  const entries = Object.entries(state.teams).sort(([, a], [, b]) => (b.gain ?? b.score) - (a.gain ?? a.score));
  const finished = state.phase === 'closed';
  const winners = finished ? entries.filter(([, team]) => team.workers && team.gain === entries.find(([, item]) => item.workers)?.[1].gain) : [];
  const winnerText = winners.length ? '<p><strong>' + (winners.length > 1 ? '공동 우승' : '우승') + '</strong> · ' +
    winners.map(([id]) => state.countries[id].name).join(', ') + '</p>' : '';
  return '<section class="card stack"><h2>' + (finished ? '최종 결과' : '국가별 납품') +
    '</h2>' + winnerText + '<div class="scroll"><table><thead><tr><th>국가</th><th>인적 자원</th><th>납품 점수</th>' +
    (state.phase === 'closed' ? '<th>자력 기준</th><th>증가분</th>' : '') +
    '</tr></thead><tbody>' + entries.map(([id, team]) => '<tr><td>' + state.countries[id].name +
      '</td><td>' + team.workers + '명</td><td>' + team.score + '</td>' +
      (team.gain === null ? '' : '<td>' + team.baseline + '</td><td><strong>' + (team.gain > 0 ? '+' : '') + team.gain + '</strong></td>') + '</tr>').join('') + '</tbody></table></div></section>';
}
const signedScore = value => (value > 0 ? '+' : '') + value;
function groupAnalysis(id) {
  const team = state.teams[id];
  const maximum = Math.max(team.baseline, team.score, 1);
  const bar = (label, score, kind) => '<div class="comparison-row"><span>' + label +
    '</span><div class="comparison-track" aria-hidden="true"><span class="' + kind + '" style="width:' +
    Math.round(score * 100 / maximum) + '%"></span></div><strong>' + score + '점</strong></div>';
  return '<section class="card stack analysis-card"><div class="split"><h2>' + state.countries[id].name +
    ' 모둠 결과</h2><span class="pill ' + (team.gain < 0 ? 'negative' : '') + '">자급자족 대비 ' + signedScore(team.gain) +
    '점</span></div><div class="stack">' + bar('자급자족 최대', team.baseline, 'baseline-bar') + bar('실제 납품', team.score, 'result-bar') +
    '</div><div class="scroll"><table><thead><tr><th>주문</th><th>자급자족 최대 계획</th><th>실제 납품</th></tr></thead><tbody>' +
    Object.entries(state.orders).map(([key, order]) => '<tr><td>' + order.name + '</td><td>' + team.benchmark[key] +
      '건</td><td>' + team.fulfilled[key] + '건</td></tr>').join('') +
    '</tbody></table></div><small>같은 학생 수·시장 시간·시작 자원·원료 보충을 적용한 자급자족 최대 점수와 비교했어요. 차이에는 생산·납품 결정도 반영됩니다.</small></section>';
}
function teacherProgress() {
  const waiting = state.phase === 'waiting';
  return '<section class="stack" aria-labelledby="country-progress"><h2 id="country-progress">국가별 진행 상황</h2>' +
    '<div class="country-monitor">' + Object.entries(state.teams).map(([id, team]) => {
      const country = state.countries[id];
      const made = Object.values(team.produced).reduce((sum, amount) => sum + amount, 0);
      const status = waiting ? (team.workers === team.seats ? '입장 완료' : '입장 대기') :
        (!team.workers ? '미참여' : team.busy ? team.busy + '명 생산 중' : '생산 대기');
      return '<article class="card country-monitor-card country-' + id + '"><div class="split"><div class="row"><span class="tag" aria-hidden="true">' +
        country.mark + '</span><h3>' + country.name + '</h3></div><span class="pill' + (team.busy ? ' country-working' : '') + '">' + status +
        '</span></div><div class="join-meter"><span>입장 <strong>' + team.workers + '/' + team.seats + '명</strong></span>' +
        '<progress aria-label="' + country.name + ' 입장 인원" max="' + team.seats + '" value="' + team.workers + '"></progress></div>' +
        (waiting ? '<p class="country-note">' + country.note + '</p>' :
          '<dl class="country-metrics"><div><dt>완제품</dt><dd>' + made + '개</dd></div><div><dt>체결</dt><dd>' +
          team.negotiations.settled + '건</dd></div><div><dt>납품</dt><dd>' + team.score + '점</dd></div></dl>') + '</article>';
    }).join('') + '</div></section>';
}
function teacher() {
  const teams = Object.values(state.teams);
  const joined = teams.reduce((sum, team) => sum + team.workers, 0);
  const ready = teams.filter(team => team.workers === team.seats).length;
  const busy = teams.reduce((sum, team) => sum + team.busy, 0);
  const trades = teams.reduce((sum, team) => sum + team.negotiations.settled, 0) / 2;
  const score = teams.reduce((sum, team) => sum + team.score, 0);
  const share = new URL(teacherEntry ? '../' : './', location.href);
  share.searchParams.set('code', state.code);
  const waiting = state.phase === 'waiting';
  const open = state.phase === 'open';
  const closed = state.phase === 'closed';
  const stage = waiting ? '입장 대기' : open ? '시장 운영 중' : '수업 마감';
  const code = '<div class="teacher-round-value"><span>수업 코드</span><strong class="code">' + state.code + '</strong></div>';
  const timer = '<div class="teacher-round-value"><span>남은 시장 시간</span><strong class="timer" data-market-clock></strong></div>';
  const headerControls = waiting ? code +
    '<div class="teacher-actions"><button class="secondary" data-copy="' + safe(share) + '">학생 입장 링크 복사</button>' +
    '<button class="primary" data-action="start"' + (!joined ? ' disabled' : '') + '>시장 열기</button></div>' :
    open ? timer + '<button class="secondary teacher-close" data-action="close">시장 마감</button>' : '';
  const cards = waiting ? [
    ['학생 입장', joined + ' / ' + state.size + '명'],
    ['전원 입장한 국가', ready + ' / ' + teams.length + '개국'],
    ['시장 운영 시간', state.minutes + '분'],
  ] : [
    ['참여 학생', joined + '명'],
    ...(open ? [['지금 생산 중', busy + '명']] : []),
    ['거래 체결', trades + '건'],
    ['학급 납품 점수', score + '점'],
  ];
  const panes = { overview: closed ? '수업 결과' : '진행 상황', resources: '자원 지도', trades: '교역 기록' };
  const navigation = '<nav class="tabs teacher-tabs" aria-label="교사 대시보드 메뉴">' + Object.entries(panes).map(([key, label]) =>
    '<button data-teacher-pane="' + key + '"' + (key === teacherPane ? ' aria-current="page"' : '') + '>' + label + '</button>').join('') + '</nav>';
  const result = () => scoreboard() + '<section class="stack"><h2>모둠별 자급자족 비교</h2><div class="grid">' +
    Object.keys(state.teams).filter(id => state.teams[id].workers).map(groupAnalysis).join('') + '</div></section>';
  const overview = () => '<div class="teacher-overview">' + teacherProgress() + activity() + '</div>';
  const resources = () => '<section class="stack"><h2>세계 자원 지도</h2>' + countryCards() + '</section>';
  const trading = () => '<section class="stack"><h2>교역 기록</h2>' + (state.trades.length ? state.trades.map(tradeCard).join('') :
    '<div class="card"><p class="muted">학생들이 제안을 보내면 이곳에 표시됩니다.</p></div>') + '</section>';
  const pane = { overview: closed ? result : overview, resources, trades: trading }[teacherPane];
  return '<div class="teacher-desk stack"><header class="teacher-banner ' + state.phase + '"><div class="teacher-banner-copy">' +
    '<span class="teacher-phase">' + stage + '</span><h1>' + (classroomLabel(state.classroom) || '세계 무역항') + '</h1></div>' +
    (headerControls ? '<div class="teacher-banner-controls">' + headerControls + '</div>' : '') + '</header>' +
    '<dl class="teacher-stats">' + cards.map(([label, value]) =>
      '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>' +
    navigation + '<div class="stack">' + pane() + '</div></div>';
}
function harborScene() {
  return '<div class="harbor-scene" aria-hidden="true"><i class="harbor-water"></i><i class="harbor-quay"></i>' +
    '<i class="harbor-crane"><b></b></i><i class="harbor-ship"><b></b><b></b><b></b></i>' +
    '<i class="harbor-cargo cargo-one"></i><i class="harbor-cargo cargo-two"></i><i class="harbor-cargo cargo-three"></i></div>';
}
const lineNames = { food: '농장', fabric: '직물 공장', battery: '배터리 공장', chip: '반도체 공장' };
function lineArt(item) {
  return '<div class="line-art art-' + item + '" aria-hidden="true"><span class="art-ground"></span>' +
    '<span class="art-object"><i></i><i></i><i></i></span><span class="art-belt"><i></i><i></i><i></i></span></div>';
}
function factory() {
  const { country: id, job } = state.me;
  const stock = state.teams[id].stock;
  const country = state.countries[id];
  const batch = state.batchSize || 1;
  return '<div class="stack"><div class="factory-heading split"><h2>생산라인</h2><p>한 번에 한 작업 · 작업당 ' + batch + '개</p></div>' +
    (job ? '<section class="card stack running-job"><div class="split"><h2>' + state.goods[job.product] +
      ' 생산 중</h2><span class="pill" id="work-seconds"></span></div><progress aria-label="생산 진행률" id="worker-progress" max="' +
      country.seconds[state.products.indexOf(job.product)] + '" value="0"></progress><small>완성되면 공동 창고에 ' +
      batch + '개가 들어갑니다.</small></section>' : '') +
    '<div class="factory-grid">' + state.products.map((key, index) => {
      const [resource, count] = state.inputs[key];
      const short = stock[resource] < count;
      const running = job?.product === key;
      return '<article class="line-card line-' + key + (running ? ' line-running' : '') + '">' + lineArt(key) +
        '<div class="line-body stack"><div class="split"><h3>' + lineNames[key] + '</h3><span class="pill">' +
        country.seconds[index] + '초</span></div><div class="line-details"><strong>' + state.goods[key] + ' +' + batch +
        '</strong><span>창고 ' + stock[key] + '개</span></div><small>' + (state.goods[resource] || '농지') + ' ' + count +
        ' 사용 · 개당 ' + state.values[key] + '점</small><button class="primary" data-action="produce" data-product="' + key + '"' +
        (job || short ? ' disabled' : '') + '>' + (running ? '가동 중' : short ? '자원 부족' : batch + '개 생산') + '</button></div></article>';
    }).join('') + '</div></div>';
}
function options(items, selected = '') {
  return Object.entries(items).map(([key, name]) => '<option value="' + key + '"' + (key === selected ? ' selected' : '') + '>' + safe(name) + '</option>').join('');
}
function rateLabel(give, take) {
  return state.goods[give] + ' 1개당 ' + state.goods[take];
}
function rateInput(label) {
  return '<div class="stack fee-field"><label>' + label + '<input name="rate" type="number" inputmode="decimal" min=".01" max="20" step=".01" placeholder="예: 1.25" required></label>' +
    '<div class="quote-choices" aria-label="자주 쓰는 비율">' + [0.5, 0.75, 1, 1.25, 1.5, 2].map(rate =>
      '<button type="button" class="secondary compact" data-rate="' + rate + '">' + rate + '</button>').join('') + '</div></div>';
}
function comparison(give, take, seller, buyer) {
  const a = state.products.indexOf(give);
  const b = state.products.indexOf(take);
  if (a < 0 || b < 0 || a === b) return '서로 다른 완제품 두 가지를 골라 비교하세요.';
  const reference = country => {
    const seconds = state.countries[country].seconds;
    return (seconds[a] / seconds[b]).toLocaleString('ko-KR', { maximumFractionDigits: 3 });
  };
  return '노동시간 기준 기회비용 (' + rateLabel(give, take) + ') · ' +
    state.countries[seller].name + ' ' + reference(seller) + ' / ' + state.countries[buyer].name + ' ' + reference(buyer);
}
function frontierCard(give, take, seller, buyer) {
  const x = state.products.indexOf(give);
  const y = state.products.indexOf(take);
  if (x < 0 || y < 0 || x === y) return '';
  const pair = [seller, buyer].map((id, index) => {
    const { land, cotton, ore, rates, seconds, name } = state.countries[id];
    const workers = state.teams[id].workers;
    return {
      name, workers, color: index ? '#245dcc' : '#147352', cost: seconds[x] / seconds[y],
      points: productionFrontier({
        workers, seconds: 300, xTime: seconds[x], yTime: seconds[y],
        xInput: state.inputs[give], yInput: state.inputs[take], stock: { land, cotton, ore, rates },
      }).map(([a, b]) => [a * (state.batchSize || 1), b * (state.batchSize || 1)]),
    };
  });
  const maxX = Math.max(1, ...pair.flatMap(country => country.points.map(([value]) => value)));
  const maxY = Math.max(1, ...pair.flatMap(country => country.points.map(([, value]) => value)));
  const xAt = value => 41 + 251 * value / maxX;
  const yAt = value => 138 - 112 * value / maxY;
  const marks = pair.map((country, index) => {
    const line = country.points.map(([amountX, amountY]) => xAt(amountX) + ',' + yAt(amountY)).join(' ');
    return '<polyline points="' + line + '" fill="none" stroke="' + country.color + '" stroke-width="2.8"' +
      (index ? ' stroke-dasharray="6 4"' : '') + '/>' +
      country.points.map(([a, b]) => '<circle cx="' + xAt(a) + '" cy="' + yAt(b) +
        '" r="2.7" fill="' + country.color + '"><title>' + country.name + ' ' + state.goods[give] + ' ' + a + '개, ' +
        state.goods[take] + ' ' + b + '개</title></circle>').join('');
  }).join('');
  const ticks = (max, position, axis) => [...new Set([0, Math.round(max / 2), max])].map(value =>
    axis === 'x' ? '<text x="' + position(value) + '" y="154" text-anchor="middle">' + value + '</text>' :
      value ? '<text x="33" y="' + (position(value) + 3) + '" text-anchor="end">' + value + '</text>' : '').join('');
  const fmt = value => value.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
  const favorable = pair[0].cost < pair[1].cost
    ? fmt(pair[0].cost) + ' 초과 · ' + fmt(pair[1].cost) + ' 미만'
    : '이 수출 방향에는 양국 모두 노동시간을 아끼는 비율이 없어요.';
  return '<figure class="frontier"><figcaption><strong>생산가능곡선</strong> <small>같은 5분 · 실제 입장 인원 · 원료 자동 보충 포함</small></figcaption>' +
    '<svg viewBox="0 0 320 179" role="img" aria-label="' + safe(pair.map(country => country.name + ' 노동자 ' + country.workers +
      '명, ' + state.goods[give] + ' 최대 ' + country.points.at(-1)[0] + '개, ' + state.goods[take] +
      ' 최대 ' + country.points[0][1] + '개').join(' / ')) + '">' +
    '<path d="M41 24V138H298 M41 82H292" fill="none" class="chart-grid"/>' +
    ticks(maxX, xAt, 'x') + ticks(maxY, yAt, 'y') + marks +
    '<text x="41" y="14">' + state.goods[take] + ' (개)</text><text x="292" y="172" text-anchor="end">' +
    state.goods[give] + ' (개)</text></svg>' +
    '<div class="legend">' + pair.map((country, index) => '<span><b style="color:' + country.color + '">' +
      (index ? '점선 ' : '실선 ') + country.name +
      '</b> · ' + state.goods[give] + ' 1개를 만들면 ' + state.goods[take] + ' ' + fmt(country.cost) + '개 포기*</span>').join('') + '</div>' +
    '<p class="chart-range"><strong>서로 유리한 기준 비율</strong> ' + favorable + '</p>' +
    '<small>* 노동시간으로 환산한 값입니다. 원료가 부족하거나 완제품 단위로 계획하면 실제 가능한 조합은 그래프의 점을 보세요.</small></figure>';
}
function effectsCard(trade) {
  if (!trade.effects) return '';
  const signed = value => (value > 0 ? '+' : '') + value;
  const labor = value => value === null ? '—' : value === 0 ? '변화 없음' :
    Math.abs(value).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + '초 ' + (value > 0 ? '절약' : '추가');
  return '<div class="trade-effects"><h4>이번 거래로 무엇이 달라졌나요?</h4><div class="scroll">' +
    '<table><thead><tr><th>국가</th><th>물품 가치</th><th>자체 생산 대비 노동</th><th>지금 납품 가능</th></tr></thead><tbody>' +
    ['seller', 'buyer'].map(side => {
      const effect = trade.effects[side];
      return '<tr><td>' + state.countries[trade[side]].name + '</td><td>' +
        (Number.isFinite(effect.value) ? signed(effect.value) + '점' : '—') + '</td><td>' + labor(effect.labor) +
        '</td><td>' + signed(effect.delivery) + '건</td></tr>';
    }).join('') + '</tbody></table></div><small>' +
    (trade.effects.resourceLimited ? '당시 자원이나 시간이 부족한 경우도 노동시간 차이는 생산표를 기준으로 표시합니다. ' : '') +
    '물품 가치는 받은 물품 점수에서 준 물품 점수를 뺀 값입니다. 납품 가능 건수는 거래 전후의 창고를 비교한 값입니다.</small></div>';
}
function tradeCard(trade) {
  const recipient = trade.buyer === state.me.country;
  const actionable = trade.status === 'pending' && state.phase === 'open' && !state.me.teacher;
  const label = { pending: '응답 대기', settled: '체결', failed: '결렬', cancelled: '취소' }[trade.status];
  return '<article class="card stack trade ' + trade.status + '"><div class="split"><h3>' +
    state.countries[trade.seller].name + ' → ' + state.countries[trade.buyer].name +
    '</h3><span class="pill">' + label + '</span></div><p>' + state.goods[trade.give] + ' ↔ ' + state.goods[trade.take] + '</p>' +
    '<small>' + comparison(trade.give, trade.take, trade.seller, trade.buyer) + '</small>' +
    (state.products.includes(trade.give) && state.products.includes(trade.take) ?
      '<details data-trade="' + trade.id + '"><summary>두 나라의 생산가능곡선 보기</summary>' + frontierCard(trade.give, trade.take, trade.seller, trade.buyer) + '</details>' : '') +
    (trade.minimum === null ? '' : '<small>판매 최소 ' + trade.minimum / 100 + (trade.maximum ? ' · 구매 최대 ' + trade.maximum / 100 : '') + '</small>') +
    (trade.rate != null ? '<p>중간값 <strong>' + trade.rate + '</strong> · ' + rateLabel(trade.give, trade.take) + '</p>' : '') +
    (trade.status === 'settled' ? '<p><strong>' + state.goods[trade.give] + ' ' + trade.giveCount + ' ↔ ' + state.goods[trade.take] + ' ' + trade.takeCount + '</strong></p>' : '') +
    effectsCard(trade) +
    (trade.reason ? '<p>' + safe(trade.reason) + (trade.giveUnit ? ' · 최소 묶음 ' + trade.giveUnit + ':' + trade.takeUnit : '') + '</p>' : '') +
    (actionable && recipient ? '<form data-form="answer" data-id="' + trade.id + '"><div class="two">' +
      rateInput(rateLabel(trade.give, trade.take) + ' 최대') + '<label>받을 ' + state.goods[trade.give] +
      ' 최대 수량<input name="limit" type="number" min="1" max="100" value="' + (state.batchSize || 1) + '" required></label></div>' +
      '<small>우리 창고에 줄 ' + state.goods[trade.take] + ' ' + state.teams[state.me.country].stock[trade.take] +
      '개가 있습니다. 상대의 최소 비율은 제출 후 공개됩니다.</small>' +
      '<div class="row"><button class="primary">제안 제출</button><button type="button" class="secondary" data-action="decline" data-id="' +
      trade.id + '">거절</button></div></form>' : '') +
    (actionable && !recipient ? '<div><button class="secondary compact" data-action="cancel" data-id="' + trade.id + '">제안 취소</button></div>' : '') +
    '</article>';
}
function offerSummary(give, take) {
  const stock = state.teams[state.me.country].stock[give];
  return '<div><span>내가 보낼 제품</span><strong>' + state.goods[give] + '</strong><small>창고 ' + stock +
    '개 · 개당 ' + state.values[give] + '점</small></div><b aria-hidden="true">⇄</b><div><span>내가 받을 제품</span><strong>' +
    state.goods[take] + '</strong><small>개당 ' + state.values[take] + '점</small></div>';
}
function market() {
  const choices = Object.fromEntries(Object.entries(state.countries).filter(([id]) => id !== state.me.country && state.teams[id].workers > 0)
    .map(([id, country]) => [id, country.name]));
  const buyer = Object.keys(choices)[0];
  const stock = state.teams[state.me.country].stock;
  const give = [...state.products].reverse().find(item => stock[item] > 0) || 'chip';
  const take = give === 'battery' ? 'chip' : 'battery';
  const incoming = state.trades.filter(trade => trade.status === 'pending' && trade.buyer === state.me.country);
  const history = state.trades.filter(trade => !incoming.includes(trade));
  const finishedGoods = Object.fromEntries(state.products.map(item => [item, state.goods[item] + ' · ' + state.values[item] + '점']));
  return '<div class="stack">' +
    (incoming.length ? '<div class="split"><h2>받은 제안</h2><span class="pill incoming-count">' + incoming.length + '건 대기</span></div>' +
      incoming.map(tradeCard).join('') : '') +
    (buyer ? '<section class="card stack market-form"><div><h2>새 교역 제안</h2><p class="muted">상대와 제품을 고르고 받아들일 조건을 제시하세요.</p></div><form data-form="offer">' +
    '<label>상대국<select name="buyer">' + options(choices) + '</select></label><div class="two"><label>내가 줄 제품<select name="give">' +
    options(finishedGoods, give) + '</select></label><label>내가 받을 제품<select name="take">' + options(finishedGoods, take) +
    '</select></label></div><div class="exchange-strip" data-exchange>' + offerSummary(give, take) + '</div><div class="two">' +
    rateInput(rateLabel(give, take) + ' 최소') + '<label>줄 수 있는 최대 수량<input name="limit" type="number" min="1" max="' +
    stock[give] + '" value="' + Math.min(stock[give], state.batchSize || 1) + '" required></label></div><small data-compare>' +
    comparison(give, take, state.me.country, buyer) + '</small><div data-frontier>' +
    frontierCard(give, take, state.me.country, buyer) + '</div><button class="primary"' + (!stock[give] ? ' disabled' : '') + '>상대국에 제안</button></form></section>' :
    '<section class="card"><p>다른 나라 학생이 입장하면 제안할 수 있습니다.</p></section>') +
    '<h2>보낸 제안과 거래 기록</h2>' + (history.map(tradeCard).join('') || '<p class="muted">기록된 협상이 없습니다.</p>') + '</div>';
}
function delivery() {
  const team = state.teams[state.me.country];
  return '<div class="grid">' + Object.entries(state.orders).map(([id, order]) => {
    const count = Math.min(order.limit - team.fulfilled[id], ...order.items.map(item => team.stock[item]));
    return '<article class="card stack"><div class="split"><h3>' + order.name + '</h3><span class="pill">세트당 ' +
      order.points + '점</span></div><p>' + order.items.map(item => state.goods[item] + ' 1개').join(' + ') + '</p><small>납품 ' +
      team.fulfilled[id] + '/' + order.limit + ' · 지금 ' + count + '건 가능</small><button class="primary" data-action="deliver" data-order="' +
      id + '" data-quantity="' + count + '"' + (count ? '' : ' disabled') + '>' +
      (count ? count + '건 한꺼번에 납품' : '납품할 재고 부족') + '</button></article>';
  }).join('') + '</div>';
}
function warehouse(team) {
  return '<section class="card stack"><h2>우리 나라 공동 창고</h2>' + metrics(team.stock) +
    '<small>완제품 재고에서 납품과 교역을 하게 됩니다.</small>' +
    '<ul class="list">' + ['cotton', 'ore'].map(item => '<li class="split"><strong>' + state.goods[item] +
      '</strong><small data-replenish="' + item + '"></small></li>').join('') + '</ul></section>' +
    '<section class="card stack"><h2>생산 기록</h2><div class="scroll"><table><thead><tr><th>완제품</th><th>내 생산</th><th>국가 총생산</th></tr></thead><tbody>' +
    state.products.map(item => '<tr><td>' + state.goods[item] + '</td><td>' + state.me.produced[item] +
      '</td><td>' + team.produced[item] + '</td></tr>').join('') + '</tbody></table></div></section>';
}
function student() {
  const team = state.teams[state.me.country];
  const country = state.countries[state.me.country];
  const incoming = state.trades.filter(trade => trade.status === 'pending' && trade.buyer === state.me.country).length;
  return '<div class="title nation-header"><div class="row"><span class="tag nation-tag">' + country.mark +
    '</span><div><h1>' + country.name + '</h1><p class="muted">' +
    (state.classroom ? classroomLabel(state.classroom) + ' · ' : '') + safe(state.me.name) + ' · 인적 자원 ' + team.workers +
    '명</p></div></div><span class="pill nation-score">납품 ' + team.score + '점</span></div>' +
    (state.phase === 'waiting' ? '<section class="card stack"><h2>시장 개장 대기 중</h2><p class="muted">개장하면 공장, 무역항, 납품처를 함께 이용할 수 있습니다.</p></section><div class="section">' +
      countryCards() + '</div>' : state.phase === 'closed' ? '<div class="stack">' + groupAnalysis(state.me.country) + scoreboard() + '</div><div class="stack section"><h2>우리 국가의 협상</h2>' + state.trades.map(tradeCard).join('') + '</div>' :
      '<nav class="tabs" aria-label="시장 메뉴">' + Object.entries({ factory: '공장', market: '무역항', delivery: '납품처', map: '자원 지도' }).map(([key, name]) =>
        '<button data-tab="' + key + '"' + (tab === key ? ' aria-current="page"' : '') + '>' + name +
        (key === 'market' && incoming ? ' <span class="tab-count" aria-label="새 제안 ' + incoming + '건">' + incoming + '</span>' : '') + '</button>').join('') +
      '</nav><div class="layout"><div>' + ({ factory, market, delivery, map: countryCards }[tab])() +
      '</div><aside class="stack">' + warehouse(team) + activity() + '</aside></div>');
}
function render(force = false) {
  if (!state) return landing();
  document.body.classList.toggle('playing', !state.me.teacher);
  status.innerHTML = '<div class="row"><span class="pill">' +
    (state.phase === 'open' ? '개장 · <span id="clock" class="timer"></span>' : state.phase === 'closed' ? '시장 마감' : '개장 대기 · ' + state.code) +
    '</span><button class="secondary compact" data-leave>나가기</button></div>';
  const { now, ...data } = state;
  const next = JSON.stringify(data);
  if (force || next !== signature) {
    const drafts = new Map([...root.querySelectorAll('form[data-form]')].map(form => [
      form.dataset.form + (form.dataset.id || ''), new FormData(form),
    ]));
    const expanded = [...root.querySelectorAll('details[open][data-trade]')].map(item => item.dataset.trade);
    const active = document.activeElement;
    const teacherFocus = active?.dataset.teacherPane;
    const focus = active?.form ? [active.form.dataset.form, active.form.dataset.id, active.name] : null;
    signature = next;
    root.innerHTML = state.me.teacher ? teacher() : student();
    for (const form of root.querySelectorAll('form[data-form]')) {
      const draft = drafts.get(form.dataset.form + (form.dataset.id || ''));
      if (!draft) continue;
      for (const [name, value] of draft) if (form.elements[name]) form.elements[name].value = value;
      refreshOffer(form);
    }
    for (const id of expanded) {
      const details = root.querySelector('details[data-trade="' + cssEscape(id) + '"]');
      if (details) details.open = true;
    }
    if (teacherFocus) root.querySelector('[data-teacher-pane="' + cssEscape(teacherFocus) + '"]')?.focus({ preventScroll: true });
    if (focus) {
      const [kind, id, name] = focus;
      const form = root.querySelector('form[data-form="' + cssEscape(kind) + '"]' + (id ? '[data-id="' + cssEscape(id) + '"]' : ''));
      form?.elements[name]?.focus({ preventScroll: true });
    }
  }
  updateClock();
}
function refreshOffer(form) {
  if (form.dataset.form !== 'offer') return;
  const { give, take, buyer, rate, limit } = form.elements;
  if (!give.value || !take.value || !buyer.value) return;
  const stock = state.teams[state.me.country].stock[give.value];
  limit.max = String(stock);
  if (stock && (!Number(limit.value) || Number(limit.value) > stock)) limit.value = String(Math.min(stock, state.batchSize || 1));
  const submit = form.querySelector('button:not([type])');
  submit.disabled = !stock || give.value === take.value;
  rate.labels[0].firstChild.nodeValue = rateLabel(give.value, take.value) + ' 최소';
  form.querySelector('[data-exchange]').innerHTML = offerSummary(give.value, take.value);
  form.querySelector('[data-compare]').textContent = comparison(give.value, take.value, state.me.country, buyer.value);
  form.querySelector('[data-frontier]').innerHTML = frontierCard(give.value, take.value, state.me.country, buyer.value);
}
async function refresh() {
  if (!session || pending || refreshing) return;
  refreshing = true;
  const current = generation;
  try {
    const next = await api('/' + session.code);
    if (current !== generation || pending || (state && next.now < state.now)) return;
    state = next;
    clockOffset = state.now - Date.now();
    render();
  } catch (error) {
    if (current !== generation) return;
    if ([401, 404].includes(error.status)) {
      storeSession(null);
      state = null;
      render();
    }
    notify(error.message, true);
  } finally {
    refreshing = false;
  }
}
async function withRequest(button, callback) {
  if (pending) return;
  pending = true;
  if (button) button.disabled = true;
  try { await callback(); }
  catch (error) { notify(error.message, true); }
  finally {
    pending = false;
    if (button?.isConnected) button.disabled = false;
  }
}
function act(action, payload = {}) {
  return api('/' + session.code + '/action', { ...payload, action }).then(next => {
    state = next;
    if (state.me.teacher && action === 'close') teacherPane = 'overview';
    clockOffset = state.now - Date.now();
    render(true);
    notify(action === 'produce' ? '생산을 시작했습니다.' : action === 'offer' ? '교역 제안을 보냈습니다.' : '처리했습니다.');
  });
}
document.addEventListener('change', event => {
  if (['give', 'take', 'buyer'].includes(event.target.name) && event.target.form) refreshOffer(event.target.form);
});
document.addEventListener('submit', event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  withRequest(event.submitter, async () => {
    switch (form.dataset.form) {
      case 'lookup': {
        const data = await api('/' + encodeURIComponent(values.code) + '/join');
        if (data.phase !== 'waiting') throw new Error('입장이 마감됐습니다.');
        lobby = { code: values.code, ...data };
        landing();
        return;
      }
      case 'unlock': {
        const result = await api('/teacher-unlock', { password: values.password });
        teacherTicket = result.ticket;
        landing();
        root.querySelector('[name=grade]')?.focus();
        return;
      }
      case 'join':
      case 'create': {
        let next;
        try {
          next = form.dataset.form === 'join'
            ? await api('/' + lobby.code + '/join', values)
            : await api('', {
              teacherTicket, grade: Number(values.grade), className: values.className,
              size: Number(values.size), minutes: Number(values.minutes),
            });
        } catch (error) {
          if (form.dataset.form === 'create' && error.status === 401) {
            teacherTicket = undefined;
            landing();
          }
          throw error;
        }
        storeSession(next);
        state = await api('/' + next.code);
        clockOffset = state.now - Date.now();
        render(true);
        return;
      }
      default:
        await act(form.dataset.form, { ...values, limit: Number(values.limit), id: form.dataset.id });
    }
  });
});
document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { tab: selected, teacherPane: selectedPane, action, copy, leave, rate, ...payload } = button.dataset;
  if (rate !== undefined && button.form?.elements.rate) {
    const field = button.form.elements.rate;
    field.value = rate;
    field.focus();
  } else if (selectedPane) {
    teacherPane = selectedPane;
    render(true);
  } else if (selected) {
    tab = selected;
    render(true);
  } else if (copy) {
    try { await navigator.clipboard.writeText(copy); notify('입장 링크를 복사했습니다.'); }
    catch { window.prompt('학생 입장 링크', copy); }
  } else if (leave !== undefined) {
    storeSession(null);
    state = null;
    signature = null;
    lobby = null;
    render();
  } else if (action) {
    if (action === 'close' && !window.confirm('시장을 마감할까요? 진행 중인 작업은 종료됩니다.')) return;
    withRequest(button, () => act(action, payload));
  }
});
if (session) refresh();
else {
  landing();
  if (!teacherEntry && /^[0-9]{6}$/.test(prefCode)) {
    const lookup = root.querySelector('[data-form=lookup]');
    lookup.requestSubmit();
  }
}
setInterval(refresh, 1200);
setInterval(updateClock, 300);
