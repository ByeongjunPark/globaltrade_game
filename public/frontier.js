function gcd(a, b) {
  return b === 0 ? a : gcd(b, a % b);
}

export function linearFrontier({ workers, seconds = 60, batchSize, xTime, yTime }) {
  const workerSeconds = workers * seconds;
  const divisor = gcd(xTime, yTime);
  return {
    xMax: workerSeconds * batchSize / xTime,
    yMax: workerSeconds * batchSize / yTime,
    numerator: xTime / divisor,
    denominator: yTime / divisor,
  };
}
