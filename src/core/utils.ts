export function percentileRange(
  bins: Uint32Array,
  lo: number,
  hi: number,
): [number, number] {
  const total = bins.reduce((s, v) => s + v, 0);
  if (total === 0) return [0, 1];
  const loTarget = total * lo;
  const hiTarget = total * hi;
  let acc = 0,
    loIdx = 0,
    hiIdx = bins.length - 1;
  for (let i = 0; i < bins.length; i++) {
    acc += bins[i];
    if (acc >= loTarget && loIdx === 0) loIdx = i;
    if (acc >= hiTarget) {
      hiIdx = i;
      break;
    }
  }
  return [loIdx / bins.length, hiIdx / bins.length];
}
