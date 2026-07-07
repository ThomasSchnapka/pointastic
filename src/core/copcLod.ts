// Pure LOD math — no Three.js, React, or DOM imports.
import { MaxHeap } from "./priorityQueue";

export function parseKey(key: string): {
  d: number;
  x: number;
  y: number;
  z: number;
} {
  const [d, x, y, z] = key.split("-").map(Number);
  return { d, x, y, z };
}

export function nodeBounds(
  key: string,
  rootMin: [number, number, number],
  rootMax: [number, number, number],
): { min: [number, number, number]; max: [number, number, number] } {
  const { d, x, y, z } = parseKey(key);
  const cells = 1 << d;
  const sx = (rootMax[0] - rootMin[0]) / cells;
  const sy = (rootMax[1] - rootMin[1]) / cells;
  const sz = (rootMax[2] - rootMin[2]) / cells;
  const min: [number, number, number] = [
    rootMin[0] + x * sx,
    rootMin[1] + y * sy,
    rootMin[2] + z * sz,
  ];
  return { min, max: [min[0] + sx, min[1] + sy, min[2] + sz] };
}

// planes: 6 planes × 4 coefficients (a,b,c,d) in row-major order.
// A point P is inside the frustum if for all planes: a*px + b*py + c*pz + d >= 0
export function boxIntersectsFrustum(
  min: [number, number, number],
  max: [number, number, number],
  planes: number[],
): boolean {
  for (let i = 0; i < 6; i++) {
    const a = planes[i * 4];
    const b = planes[i * 4 + 1];
    const c = planes[i * 4 + 2];
    const d = planes[i * 4 + 3];
    // Positive vertex (farthest in plane normal direction)
    const px = a >= 0 ? max[0] : min[0];
    const py = b >= 0 ? max[1] : min[1];
    const pz = c >= 0 ? max[2] : min[2];
    if (a * px + b * py + c * pz + d < 0) return false;
  }
  return true;
}

export function parentKey(key: string): string | null {
  const { d, x, y, z } = parseKey(key);
  if (d === 0) return null;
  return `${d - 1}-${x >> 1}-${y >> 1}-${z >> 1}`;
}

export function childKeys(key: string): string[] {
  const { d, x, y, z } = parseKey(key);
  const nd = d + 1;
  const keys: string[] = [];
  for (let dx = 0; dx < 2; dx++)
    for (let dy = 0; dy < 2; dy++)
      for (let dz = 0; dz < 2; dz++)
        keys.push(`${nd}-${x * 2 + dx}-${y * 2 + dy}-${z * 2 + dz}`);
  return keys;
}

function screenPixelRadius(
  min: [number, number, number],
  max: [number, number, number],
  camX: number,
  camY: number,
  camZ: number,
  halfTanFovY: number,
  screenHeight: number,
): number {
  const cx = (min[0] + max[0]) / 2;
  const cy = (min[1] + max[1]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const dist = Math.sqrt(
    (camX - cx) ** 2 + (camY - cy) ** 2 + (camZ - cz) ** 2,
  );
  const radius =
    Math.sqrt(
      (max[0] - min[0]) ** 2 + (max[1] - min[1]) ** 2 + (max[2] - min[2]) ** 2,
    ) / 2;
  return (radius / Math.max(dist, 1) / halfTanFovY) * screenHeight * 0.5;
}

export interface SelectVisibleNodesParams {
  frustumPlanes: number[];
  camX: number;
  camY: number;
  camZ: number;
  nodeIndex: Record<string, number>; // key → pointCount
  loadedKeys: Set<string>;
  rootMin: [number, number, number];
  rootMax: [number, number, number];
  pointBudgetMax: number;
  screenHeight: number;
  fovY: number; // radians
  minScreenPx?: number; // nodes below this threshold are skipped (default: 10)
}

export interface SelectVisibleNodesResult {
  toLoad: string[];
  toEvict: string[];
  desiredKeys: Set<string>;
  screenPxMap: Map<string, number>; // key → computed screenPx (debug)
}

export function selectVisibleNodes(
  p: SelectVisibleNodesParams,
): SelectVisibleNodesResult {
  const minPx = p.minScreenPx ?? 10;
  const halfTanFovY = Math.tan(p.fovY / 2);
  const desiredKeys = new Set<string>();
  const screenPxMap = new Map<string, number>();
  const toLoad: string[] = [];
  let budgetUsed = 0;

  type Entry = { key: string; screenPx: number; pointCount: number };
  const heap = new MaxHeap<Entry>((e) => e.screenPx);

  const rootBounds = nodeBounds("0-0-0-0", p.rootMin, p.rootMax);
  const rootPx = screenPixelRadius(
    rootBounds.min,
    rootBounds.max,
    p.camX,
    p.camY,
    p.camZ,
    halfTanFovY,
    p.screenHeight,
  );
  if ("0-0-0-0" in p.nodeIndex) {
    heap.push({
      key: "0-0-0-0",
      screenPx: rootPx,
      pointCount: p.nodeIndex["0-0-0-0"],
    });
  }

  while (heap.size > 0) {
    const { key, screenPx, pointCount } = heap.pop()!;

    const { min, max } = nodeBounds(key, p.rootMin, p.rootMax);
    const { d } = parseKey(key);

    if (d > 0 && !boxIntersectsFrustum(min, max, p.frustumPlanes)) continue;
    if (d > 0 && screenPx < minPx) continue;
    if (budgetUsed + pointCount > p.pointBudgetMax) continue;

    desiredKeys.add(key);
    screenPxMap.set(key, screenPx);
    budgetUsed += pointCount;
    if (!p.loadedKeys.has(key)) toLoad.push(key);

    for (const child of childKeys(key)) {
      if (!(child in p.nodeIndex)) continue;
      const cb = nodeBounds(child, p.rootMin, p.rootMax);
      const cpx = screenPixelRadius(
        cb.min,
        cb.max,
        p.camX,
        p.camY,
        p.camZ,
        halfTanFovY,
        p.screenHeight,
      );
      heap.push({ key: child, screenPx: cpx, pointCount: p.nodeIndex[child] });
    }
  }

  const toEvict: string[] = [];
  for (const key of p.loadedKeys) {
    if (!desiredKeys.has(key)) toEvict.push(key);
  }

  return { toLoad, toEvict, desiredKeys, screenPxMap };
}
