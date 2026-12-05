import { canSchedule } from '../rules.js';

export function productionFrontier({ workers, seconds, xTime, yTime, xInput, yInput, stock }) {
  if (!workers) return [[0, 0]];
  const capacity = (input, duration) => {
    const [resource, amount] = input;
    const interval = stock.rates?.[resource] || Infinity;
    return Math.min(Math.floor((stock[resource] + Math.floor(seconds / interval)) / amount),
      workers * Math.floor(seconds / duration));
  };
  const xCap = capacity(xInput, xTime);
  let highestY = capacity(yInput, yTime);
  const points = [];
  for (let x = 0; x <= xCap; x++) {
    while (highestY >= 0 && !canSchedule({
      counts: [x, highestY], times: [xTime, yTime], resources: [xInput[0], yInput[0]], stock, workers, time: seconds,
    })) highestY--;
    if (highestY < 0) break;
    points.push([x, highestY]);
  }
  return points;
}
