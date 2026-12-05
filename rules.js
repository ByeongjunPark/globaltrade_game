export const goods = {
  cotton: '원면', ore: '광물', food: '식량', fabric: '직물', battery: '배터리', chip: '반도체',
};
export const products = ['food', 'fabric', 'battery', 'chip'];
export const countries = {
  br: { name: '브라질', mark: 'BR', note: '농업과 면화 공급', land: 12, cotton: 12, ore: 4, seconds: [50, 65, 110, 125] },
  jp: { name: '일본', mark: 'JP', note: '반도체 관련 산업과 원료 수입', land: 5, cotton: 4, ore: 6, seconds: [95, 100, 75, 50] },
  vn: { name: '베트남', mark: 'VN', note: '농업과 섬유 가공', land: 9, cotton: 5, ore: 4, seconds: [65, 45, 105, 120] },
  kr: { name: '한국', mark: 'KR', note: '배터리와 반도체 제조', land: 5, cotton: 4, ore: 7, seconds: [100, 85, 50, 65] },
  au: { name: '호주', mark: 'AU', note: '농업과 광물 수출', land: 11, cotton: 7, ore: 13, seconds: [55, 80, 95, 105] },
  cl: { name: '칠레', mark: 'CL', note: '광물 생산과 수출', land: 6, cotton: 3, ore: 15, seconds: [80, 105, 85, 110] },
};
export const inputs = { food: ['land', 1], fabric: ['cotton', 1], battery: ['ore', 1], chip: ['ore', 1] };
export const orders = {
  living: { name: '생활물자 세트', items: ['food', 'fabric'], points: 1, limit: 7 },
  tech: { name: '전자기기 세트', items: ['battery', 'chip'], points: 1, limit: 7 },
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
export function secondsFor(countryId, product) {
  return countries[countryId].seconds[products.indexOf(product)];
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
export function settle(minimum, maximum, sellerStock, buyerStock, sellerLimit, buyerLimit) {
  if (minimum > maximum) return { reason: '제안 범위가 겹치지 않음' };
  const sum = minimum + maximum;
  const divisor = gcd(sum, 200);
  const giveUnit = 200 / divisor;
  const takeUnit = sum / divisor;
  const count = Math.min(Math.floor(Math.min(sellerStock, sellerLimit, buyerLimit) / giveUnit), Math.floor(buyerStock / takeUnit));
  if (count < 1) return { reason: '교환할 정수 묶음 또는 재고 부족', rate: sum / 200, giveUnit, takeUnit };
  return { rate: sum / 200, give: count * giveUnit, take: count * takeUnit };
}
export function baseline(countryId, workers, time) {
  const country = countries[countryId];
  if (!workers || !time) return 0;
  const candidates = [];
  for (let living = 0; living <= Math.min(orders.living.limit, country.land, country.cotton); living++) {
    for (let tech = 0; tech <= Math.min(orders.tech.limit, Math.floor(country.ore / 2)); tech++) {
      candidates.push({
        score: living + tech,
        jobs: country.seconds.flatMap((seconds, index) => Array(index < 2 ? living : tech).fill(seconds)).sort((a, b) => b - a),
      });
    }
  }
  for (const { score, jobs } of candidates.sort((a, b) => b.score - a.score)) {
    if (jobs.reduce((a, b) => a + b, 0) > workers * time) continue;
    const cache = new Set();
    function place(index, remaining) {
      if (index === jobs.length) return true;
      const key = index + ':' + remaining.join(',');
      if (cache.has(key)) return false;
      cache.add(key);
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i] < jobs[index] || (i > 0 && remaining[i] === remaining[i - 1])) continue;
        const next = [...remaining];
        next[i] -= jobs[index];
        if (place(index + 1, next.sort((a, b) => b - a))) return true;
      }
      return false;
    }
    if (place(0, Array(workers).fill(time))) return score;
  }
  return 0;
}
