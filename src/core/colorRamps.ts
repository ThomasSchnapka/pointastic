export type RampName = "viridis" | "jet" | "inferno";

// Each ramp is a list of [t, r, g, b] stops, t in [0,1], rgb in [0,1]
const STOPS: Record<RampName, [number, number, number, number][]> = {
  viridis: [
    [0.0, 0.267, 0.005, 0.329],
    [0.125, 0.283, 0.141, 0.458],
    [0.25, 0.254, 0.265, 0.53],
    [0.375, 0.207, 0.372, 0.553],
    [0.5, 0.164, 0.471, 0.558],
    [0.625, 0.128, 0.567, 0.551],
    [0.75, 0.197, 0.665, 0.498],
    [0.875, 0.477, 0.756, 0.317],
    [1.0, 0.993, 0.906, 0.144],
  ],
  jet: [
    [0.0, 0.0, 0.0, 0.5],
    [0.125, 0.0, 0.0, 1.0],
    [0.375, 0.0, 1.0, 1.0],
    [0.5, 0.0, 0.5, 0.0],
    [0.625, 1.0, 1.0, 0.0],
    [0.875, 1.0, 0.0, 0.0],
    [1.0, 0.5, 0.0, 0.0],
  ],
  inferno: [
    [0.0, 0.0, 0.0, 0.016],
    [0.125, 0.099, 0.022, 0.192],
    [0.25, 0.28, 0.023, 0.361],
    [0.375, 0.467, 0.055, 0.388],
    [0.5, 0.641, 0.149, 0.279],
    [0.625, 0.8, 0.278, 0.143],
    [0.75, 0.92, 0.447, 0.055],
    [0.875, 0.98, 0.651, 0.039],
    [1.0, 0.988, 0.998, 0.645],
  ],
};

export function buildLut(ramp: RampName, bins = 256): Float32Array {
  const stops = STOPS[ramp];
  const out = new Float32Array(bins * 3);
  for (let i = 0; i < bins; i++) {
    const t = i / (bins - 1);
    let lo = stops[0],
      hi = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (t >= stops[s][0] && t <= stops[s + 1][0]) {
        lo = stops[s];
        hi = stops[s + 1];
        break;
      }
    }
    const span = hi[0] - lo[0];
    const f = span < 1e-9 ? 0 : (t - lo[0]) / span;
    out[i * 3 + 0] = lo[1] + f * (hi[1] - lo[1]);
    out[i * 3 + 1] = lo[2] + f * (hi[2] - lo[2]);
    out[i * 3 + 2] = lo[3] + f * (hi[3] - lo[3]);
  }
  return out;
}

export const RAMP_NAMES: RampName[] = ["viridis", "jet", "inferno"];
