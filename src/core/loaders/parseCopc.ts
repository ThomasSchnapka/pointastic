import { Copc } from "copc";
import type { Getter } from "copc";
import { createLazPerf } from "laz-perf";

export interface CopcMeta {
  totalPoints: number;
  totalNodes: number;
  mins: [number, number, number]; // header bounds (for UI display)
  maxs: [number, number, number];
  cube: [number, number, number, number, number, number]; // octree root cube (for LOD math)
  hasRgb: boolean;
}

export interface CopcChunk {
  positions: Float32Array;
  colors: Float32Array | null;
  pointCount: number;
}

export interface CopcState {
  getter: Getter;
  copc: Copc;
  nodes: Record<
    string,
    { pointCount: number; pointDataOffset: number; pointDataLength: number }
  >;
  lazPerf: unknown;
  origin: [number, number, number];
}

function fileGetter(file: File): Getter {
  return (begin, end) =>
    file
      .slice(begin, end)
      .arrayBuffer()
      .then((b) => new Uint8Array(b));
}

function urlGetter(url: string): Getter {
  return async (begin, end) => {
    const res = await fetch(url, {
      headers: { Range: `bytes=${begin}-${end - 1}` },
    });
    return new Uint8Array(await res.arrayBuffer());
  };
}

let lazPerfPromise: Promise<unknown> | null = null;
function getLazPerf() {
  if (!lazPerfPromise) {
    lazPerfPromise = createLazPerf({
      locateFile: (path: string) => import.meta.env.BASE_URL + path,
    });
  }
  return lazPerfPromise;
}

export async function initCopc(
  source: File | string,
): Promise<{
  state: CopcState;
  meta: CopcMeta;
  nodeIndex: Record<string, number>;
}> {
  const getter =
    typeof source === "string" ? urlGetter(source) : fileGetter(source);
  const lazPerf = await getLazPerf();
  const copc = await Copc.create(getter);

  const allNodes: Record<
    string,
    { pointCount: number; pointDataOffset: number; pointDataLength: number }
  > = {};
  const pendingPages: { pageOffset: number; pageLength: number }[] = [
    copc.info.rootHierarchyPage,
  ];

  while (pendingPages.length > 0) {
    const nextPage = pendingPages.pop()!;
    const { nodes, pages } = await Copc.loadHierarchyPage(getter, nextPage);
    for (const [key, node] of Object.entries(nodes)) {
      if (node) allNodes[key] = node;
    }
    for (const subPage of Object.values(pages)) {
      if (subPage)
        pendingPages.push(
          subPage as { pageOffset: number; pageLength: number },
        );
    }
  }

  let totalPoints = 0;
  const nodeIndex: Record<string, number> = {};
  for (const [key, node] of Object.entries(allNodes)) {
    totalPoints += node.pointCount;
    nodeIndex[key] = node.pointCount;
  }

  // Detect RGB by sampling the first node's dimensions
  const firstKey = Object.keys(allNodes).sort(
    (a, b) => parseInt(a) - parseInt(b),
  )[0];
  let hasRgb = false;
  if (firstKey) {
    const view = await Copc.loadPointDataView(
      getter,
      copc,
      allNodes[firstKey],
      { lazPerf: lazPerf as never },
    );
    hasRgb = "Red" in view.dimensions;
  }

  const { min, max } = copc.header;
  const cube = copc.info.cube as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const origin: [number, number, number] = [
    (cube[0] + cube[3]) / 2,
    (cube[1] + cube[4]) / 2,
    (cube[2] + cube[5]) / 2,
  ];

  return {
    state: { getter, copc, nodes: allNodes, lazPerf, origin },
    meta: {
      totalPoints,
      totalNodes: Object.keys(allNodes).length,
      mins: min,
      maxs: max,
      cube,
      hasRgb,
    },
    nodeIndex,
  };
}

export async function fetchNode(
  state: CopcState,
  key: string,
  hasRgb: boolean,
  origin: [number, number, number] = [0, 0, 0],
): Promise<CopcChunk> {
  const node = state.nodes[key];
  if (!node) throw new Error(`Unknown node key: ${key}`);

  const view = await Copc.loadPointDataView(state.getter, state.copc, node, {
    lazPerf: state.lazPerf as never,
  });

  const positions = new Float32Array(view.pointCount * 3);
  const colors: Float32Array | null = hasRgb
    ? new Float32Array(view.pointCount * 3)
    : null;
  const getX = view.getter("X");
  const getY = view.getter("Y");
  const getZ = view.getter("Z");
  const getR = hasRgb && "Red" in view.dimensions ? view.getter("Red") : null;
  const getG =
    hasRgb && "Green" in view.dimensions ? view.getter("Green") : null;
  const getB = hasRgb && "Blue" in view.dimensions ? view.getter("Blue") : null;

  for (let i = 0; i < view.pointCount; i++) {
    positions[i * 3] = getX(i) - origin[0];
    positions[i * 3 + 1] = getY(i) - origin[1];
    positions[i * 3 + 2] = getZ(i) - origin[2];
    if (colors && getR && getG && getB) {
      colors[i * 3] = getR(i) / 65535;
      colors[i * 3 + 1] = getG(i) / 65535;
      colors[i * 3 + 2] = getB(i) / 65535;
    }
  }

  return { positions, colors, pointCount: view.pointCount };
}
