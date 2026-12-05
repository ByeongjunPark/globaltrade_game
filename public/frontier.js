// One production slot per worker, with indivisible jobs and shared inputs.
export function productionFrontier({ workers, seconds, xTime, yTime, xInput, yInput, stock }) {
  if (!workers) return [[0, 0]];
  const [xResource, xAmount] = xInput;
  const [yResource, yAmount] = yInput;
  const xCap = Math.min(Math.floor(stock[xResource] / xAmount), workers * Math.floor(seconds / xTime));
  const yCap = Math.min(Math.floor(stock[yResource] / yAmount), workers * Math.floor(seconds / yTime));
  let attainable = new Map([[0, 0]]);
  for (let worker = 0; worker < workers; worker++) {
    const next = new Map();
    for (const [xBefore, yBefore] of attainable) {
      for (let x = 0; x <= Math.min(xCap - xBefore, Math.floor(seconds / xTime)); x++) {
        const totalX = xBefore + x;
        const remainingY = xResource === yResource
          ? Math.floor((stock[yResource] - totalX * xAmount) / yAmount)
          : yCap;
        const y = Math.min(remainingY, yBefore + Math.floor((seconds - x * xTime) / yTime));
        next.set(totalX, Math.max(next.get(totalX) ?? 0, y));
      }
    }
    attainable = next;
  }
  return [...attainable].sort(([a], [b]) => a - b);
}
