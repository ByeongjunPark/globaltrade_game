export const goods = {
  cotton: '원면', ore: '광물', food: '식량', fabric: '직물', battery: '배터리', chip: '반도체',
};
export const products = ['food', 'fabric', 'battery', 'chip'];
export const values = { food: 2, fabric: 3, battery: 4, chip: 6 };
export const countries = {
  br: { rates: { cotton: 85, ore: 410 }, name: '브라질', mark: 'BR', note: '농업과 면화 공급', land: 12, cotton: 12, ore: 4, seconds: [50, 65, 110, 125] },
  jp: { rates: { cotton: 330, ore: 420 }, name: '일본', mark: 'JP', note: '반도체 관련 산업과 원료 수입', land: 5, cotton: 4, ore: 6, seconds: [95, 100, 75, 50] },
  vn: { rates: { cotton: 130, ore: 450 }, name: '베트남', mark: 'VN', note: '농업과 섬유 가공', land: 9, cotton: 5, ore: 4, seconds: [65, 45, 105, 120] },
  kr: { rates: { cotton: 360, ore: 370 }, name: '한국', mark: 'KR', note: '배터리와 반도체 제조', land: 5, cotton: 4, ore: 7, seconds: [100, 85, 50, 65] },
  au: { rates: { cotton: 150, ore: 95 }, name: '호주', mark: 'AU', note: '농업과 광물 수출', land: 11, cotton: 7, ore: 13, seconds: [55, 80, 95, 105] },
  cl: { rates: { cotton: 390, ore: 65 }, name: '칠레', mark: 'CL', note: '광물 생산과 수출', land: 6, cotton: 3, ore: 15, seconds: [80, 105, 85, 110] },
};
export const inputs = { food: ['land', 1], fabric: ['cotton', 1], battery: ['ore', 1], chip: ['ore', 1] };
export const orders = {
  living: { name: '생활물자 세트', items: ['food', 'fabric'], points: values.food + values.fabric, limit: 7 },
  tech: { name: '전자기기 세트', items: ['battery', 'chip'], points: values.battery + values.chip, limit: 7 },
};
const factoryCountries = Object.fromEntries(Object.entries(countries).map(([id, country]) => [
  id, {
    ...country,
    seconds: country.seconds.map(seconds => Math.max(12, Math.round(seconds * 0.24))),
    rates: Object.fromEntries(Object.entries(country.rates).map(([item, seconds]) => [
      item, Math.round(seconds * 0.55),
    ])),
  },
]));
const factoryOrders = Object.fromEntries(Object.entries(orders).map(([id, order]) => [id, { ...order, limit: 50 }]));
export const currentRules = { batchSize: 5, countries: factoryCountries, orders: factoryOrders };
export const originalRules = { batchSize: 1, countries, orders };
const resourcePack = 10;
export const portRules = {
  batchSize: currentRules.batchSize * resourcePack,
  resourcePack,
  countries: Object.fromEntries(Object.entries(factoryCountries).map(([id, country]) => [id, {
    ...country, land: country.land * resourcePack, cotton: country.cotton * resourcePack, ore: country.ore * resourcePack,
  }])),
  orders: Object.fromEntries(Object.entries(factoryOrders).map(([id, order]) => [id, {
    ...order, limit: order.limit * resourcePack,
  }])),
};
const headcounts = {
  18: [4, 3, 3, 3, 3, 2], 19: [4, 4, 3, 3, 3, 2], 20: [4, 4, 4, 3, 3, 2],
  21: [5, 4, 4, 3, 3, 2], 22: [5, 4, 4, 4, 3, 2], 23: [5, 5, 4, 4, 3, 2],
  24: [5, 5, 4, 4, 3, 3],
};
export function capacity(size, country) {
  return headcounts[size][Object.keys(countries).indexOf(country)];
}
export function makeInventory(country) {
  return { land: country.land, cotton: country.cotton, ore: country.ore, food: 0, fabric: 0, battery: 0, chip: 0 };
}
export function secondsFor(countryId, product, rules = originalRules) {
  return rules.countries[countryId].seconds[products.indexOf(product)];
}
export function quote(value) {
  const input = String(value);
  if (!/^(?:[0-9]|1[0-9]|20)(?:\.[0-9]{1,2})?$/.test(input)) return null;
  const units = Math.round(Number(input) * 100);
  return units > 0 && units <= 2000 ? units : null;
}
function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b);
}
export function settle(minimum, maximum, sellerStock, buyerStock, sellerLimit, buyerLimit, oneBundle = false) {
  if (minimum > maximum) return { reason: '제안 범위가 겹치지 않음' };
  const sum = minimum + maximum;
  const divisor = gcd(sum, 200);
  const giveUnit = 200 / divisor;
  const takeUnit = sum / divisor;
  const count = Math.min(Math.floor(Math.min(sellerStock, sellerLimit, buyerLimit) / giveUnit), Math.floor(buyerStock / takeUnit));
  if (count < 1) return { reason: '교환할 정수 묶음 또는 재고 부족', rate: sum / 200, giveUnit, takeUnit };
  const bundles = oneBundle ? 1 : count;
  return { rate: sum / 200, give: bundles * giveUnit, take: bundles * takeUnit };
}
export function baseline(countryId, workers, time) {
  return baselinePlan(countryId, workers, time).score;
}

export function baselinePlan(countryId, workers, time, rules = originalRules) {
  const { countries, orders, batchSize, resourcePack = 1 } = rules;
  const country = countries[countryId];
  const empty = { score: 0, living: 0, tech: 0 };
  if (!workers || !time) return empty;
  const stock = { ...country, land: Math.floor(country.land / resourcePack),
    cotton: Math.floor(country.cotton / resourcePack), ore: Math.floor(country.ore / resourcePack) };
  const cotton = stock.cotton + Math.floor(time / country.rates.cotton);
  const ore = stock.ore + Math.floor(time / country.rates.ore);
  const candidates = [];
  for (let living = 0; living <= Math.min(Math.floor(orders.living.limit / batchSize), stock.land, cotton); living++) {
    for (let tech = 0; tech <= Math.min(Math.floor(orders.tech.limit / batchSize), Math.floor(ore / 2)); tech++) {
      candidates.push({ score: batchSize * (living * orders.living.points + tech * orders.tech.points), counts: [living, living, tech, tech] });
    }
  }
  for (const { score, counts } of candidates.sort((a, b) => b.score - a.score)) {
    if (canSchedule({ counts, times: country.seconds, resources: ['land', 'cotton', 'ore', 'ore'], stock, workers, time })) {
      return { score, living: batchSize * counts[0], tech: batchSize * counts[2] };
    }
  }
  return empty;
}

// Search chronological work starts. Each worker can do one integer job at a time.
export function canSchedule({ counts, times, resources, stock, workers, time }) {
  if (!workers) return counts.every(count => !count);
  const totals = {};
  for (const [index, resource] of resources.entries()) totals[resource] = (totals[resource] || 0) + counts[index];
  if (Object.entries(totals).some(([resource, total]) => total > stock[resource] + Math.floor(time / (stock.rates?.[resource] || Infinity)))) return false;
  const order = times.map((_, index) => index).sort((a, b) => times[b] - times[a]);
  const failed = new Set();
  function place(left, available, lastStart) {
    if (left.every(count => !count)) return true;
    const labor = left.reduce((sum, count, index) => sum + count * times[index], 0);
    if (labor > available.reduce((sum, free) => sum + time - Math.max(lastStart, free), 0)) return false;
    const key = left.join(',') + ':' + available.join(',') + ':' + lastStart;
    if (failed.has(key)) return false;
    failed.add(key);
    for (const index of order) {
      if (!left[index]) continue;
      const resource = resources[index];
      const used = totals[resource] - left.reduce((sum, count, slot) => sum + (resources[slot] === resource ? count : 0), 0);
      const missing = used + 1 - stock[resource];
      const release = missing > 0 ? missing * (stock.rates?.[resource] || Infinity) : 0;
      const start = Math.max(available[0], lastStart, release);
      const finish = start + times[index];
      if (finish > time) continue;
      const rest = [...left];
      rest[index]--;
      if (place(rest, [...available.slice(1), finish].sort((a, b) => a - b), start)) return true;
    }
    return false;
  }
  return place(counts, Array(workers).fill(0), 0);
}
