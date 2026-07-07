import * as THREE from "three";
import {
  selectVisibleNodes,
  nodeBounds,
  childKeys,
  parentKey,
} from "../core/copcLod";

const HIST_BINS = 256;

interface LodState {
  nodeIndex: Record<string, number>;
  loadedKeys: Set<string>;
  nodeObjects: Map<string, THREE.Points>;
  pool: Map<
    string,
    { points: THREE.Points; pointCount: number; lastGen: number }
  >;
  poolPointCount: number;
  sceneBounds: THREE.Sphere;
  rootMin: [number, number, number];
  rootMax: [number, number, number];
  pointBudgetMax: number;
  lastCheck: number;
  generation: number;
  onNodeRequest: ((keys: string[], gen: number) => void) | null;
}

interface DebugViz {
  enabled: boolean;
  boxes: Map<string, THREE.Box3Helper>;
}

export class LodManager {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private getMaterial: () => THREE.ShaderMaterial | null;

  private state: LodState | null = null;
  private debugViz: DebugViz = { enabled: false, boxes: new Map() };

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    renderer: THREE.WebGLRenderer,
    getMaterial: () => THREE.ShaderMaterial | null,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.getMaterial = getMaterial;
  }

  get active(): boolean {
    return this.state !== null;
  }
  get sceneBounds(): THREE.Sphere | null {
    return this.state?.sceneBounds ?? null;
  }
  get generation(): number {
    return this.state?.generation ?? 0;
  }

  init(
    mins: [number, number, number],
    maxs: [number, number, number],
    cube: [number, number, number, number, number, number],
    nodeIndex: Record<string, number>,
  ): {
    sceneBounds: THREE.Sphere;
    rootMin: [number, number, number];
    rootMax: [number, number, number];
    copcMinZ: number;
    copcMaxZ: number;
  } {
    this.clear();

    const ox = (cube[0] + cube[3]) / 2;
    const oy = (cube[1] + cube[4]) / 2;
    const oz = (cube[2] + cube[5]) / 2;

    const extent = Math.max(
      maxs[0] - mins[0],
      maxs[1] - mins[1],
      maxs[2] - mins[2],
    );
    const sceneBounds = new THREE.Sphere(
      new THREE.Vector3(
        (mins[0] + maxs[0]) / 2 - ox,
        (mins[1] + maxs[1]) / 2 - oy,
        (mins[2] + maxs[2]) / 2 - oz,
      ),
      extent * 0.87,
    );

    const rootMin: [number, number, number] = [
      cube[0] - ox,
      cube[1] - oy,
      cube[2] - oz,
    ];
    const rootMax: [number, number, number] = [
      cube[3] - ox,
      cube[4] - oy,
      cube[5] - oz,
    ];
    const copcMinZ = mins[2] - oz;
    const copcMaxZ = maxs[2] - oz;

    this.state = {
      nodeIndex,
      loadedKeys: new Set(),
      nodeObjects: new Map(),
      pool: new Map(),
      poolPointCount: 0,
      sceneBounds,
      rootMin,
      rootMax,
      pointBudgetMax: this.state?.pointBudgetMax ?? 3_000_000,
      lastCheck: 0,
      generation: 0,
      onNodeRequest: null,
    };

    return { sceneBounds, rootMin, rootMax, copcMinZ, copcMaxZ };
  }

  appendChunk(
    key: string,
    gen: number,
    positions: Float32Array,
    colors: Float32Array | null,
    accumHist: (positions: Float32Array) => void,
  ) {
    const s = this.state;
    const material = this.getMaterial();
    if (!s || !material) return;
    if (gen !== s.generation) return;

    accumHist(positions);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    if (colors)
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.computeBoundingBox();

    const nodePoints = new THREE.Points(geometry, material);
    this.scene.add(nodePoints);
    s.nodeObjects.set(key, nodePoints);
    s.loadedKeys.add(key);

    const pKey = parentKey(key);
    if (pKey !== null) {
      const siblings = childKeys(pKey).filter((k) => k in s.nodeIndex);
      const allLoaded = siblings.every((k) => s.loadedKeys.has(k));
      if (allLoaded) {
        const parentPts = s.nodeObjects.get(pKey);
        if (parentPts) parentPts.visible = false;
      }
    }
  }

  setNodeRequestHandler(fn: ((keys: string[], gen: number) => void) | null) {
    if (this.state) this.state.onNodeRequest = fn;
  }

  setPointBudget(budget: number) {
    if (this.state) this.state.pointBudgetMax = budget;
  }

  setDebugViz(enabled: boolean) {
    this.debugViz.enabled = enabled;
    if (!enabled) {
      for (const helper of this.debugViz.boxes.values())
        this.scene.remove(helper);
      this.debugViz.boxes.clear();
    }
  }

  tick(frustumPlanes: number[]): boolean {
    const s = this.state;
    if (!s) return false;

    s.generation++;

    const { toLoad, toEvict, desiredKeys } = selectVisibleNodes({
      frustumPlanes,
      camX: this.camera.position.x,
      camY: this.camera.position.y,
      camZ: this.camera.position.z,
      nodeIndex: s.nodeIndex,
      loadedKeys: s.loadedKeys,
      rootMin: s.rootMin,
      rootMax: s.rootMax,
      pointBudgetMax: s.pointBudgetMax,
      screenHeight: this.renderer.domElement.clientHeight,
      fovY: this.camera.fov * (Math.PI / 180),
    });

    for (const key of toEvict) {
      const pts = s.nodeObjects.get(key);
      if (pts) {
        this.scene.remove(pts);
        pts.visible = false;
        const pointCount = s.nodeIndex[key];
        s.nodeObjects.delete(key);
        s.pool.set(key, { points: pts, pointCount, lastGen: s.generation });
        s.poolPointCount += pointCount;
      }
      s.loadedKeys.delete(key);

      const pKey = parentKey(key);
      if (pKey !== null) {
        const parentPts = s.nodeObjects.get(pKey);
        if (parentPts) parentPts.visible = true;
      }
    }

    const poolLimit = s.pointBudgetMax * 2;
    if (s.poolPointCount > poolLimit) {
      const sorted = [...s.pool.entries()].sort(
        (a, b) => a[1].lastGen - b[1].lastGen,
      );
      for (const [k, entry] of sorted) {
        entry.points.geometry.dispose();
        s.pool.delete(k);
        s.poolPointCount -= entry.pointCount;
        if (s.poolPointCount <= poolLimit) break;
      }
    }

    const stillToLoad: string[] = [];
    for (const key of toLoad) {
      const pooled = s.pool.get(key);
      if (pooled) {
        pooled.points.visible = true;
        this.scene.add(pooled.points);
        s.nodeObjects.set(key, pooled.points);
        s.loadedKeys.add(key);
        s.pool.delete(key);
        s.poolPointCount -= pooled.pointCount;

        const pKey = parentKey(key);
        if (pKey !== null) {
          const siblings = childKeys(pKey).filter((k) => k in s.nodeIndex);
          const allLoaded = siblings.every((k) => s.loadedKeys.has(k));
          if (allLoaded) {
            const parentPts = s.nodeObjects.get(pKey);
            if (parentPts) parentPts.visible = false;
          }
        }
      } else {
        stillToLoad.push(key);
      }
    }

    this.updateDebugViz(desiredKeys, stillToLoad);
    s.onNodeRequest?.(stillToLoad, s.generation);
    return true;
  }

  iterateNodePositions(cb: (positions: THREE.BufferAttribute) => void) {
    if (!this.state) return;
    for (const nodePoints of this.state.nodeObjects.values()) {
      cb(nodePoints.geometry.attributes.position as THREE.BufferAttribute);
    }
  }

  getDebugStats(): { loaded: number; rendered: number; gen: number } | null {
    const s = this.state;
    if (!s) return null;
    return {
      loaded: s.loadedKeys.size,
      rendered: [...s.nodeObjects.entries()].reduce(
        (sum, [k, pts]) => sum + (pts.visible ? (s.nodeIndex[k] ?? 0) : 0),
        0,
      ),
      gen: s.generation,
    };
  }

  accumHistogram(
    bins: Uint32Array,
    positions: Float32Array,
    zMin: number,
    zMax: number,
  ) {
    const range = zMax - zMin;
    if (range < 1e-9) return;
    const n = HIST_BINS;
    for (let i = 2; i < positions.length; i += 3) {
      const t = (positions[i] - zMin) / range;
      const b = Math.min(n - 1, Math.max(0, Math.floor(t * n)));
      bins[b]++;
    }
  }

  clear() {
    if (!this.state) return;
    for (const points of this.state.nodeObjects.values()) {
      this.scene.remove(points);
      points.geometry.dispose();
    }
    this.state.nodeObjects.clear();
    for (const entry of this.state.pool.values()) {
      entry.points.geometry.dispose();
    }
    this.state.pool.clear();
    this.state.poolPointCount = 0;
    for (const helper of this.debugViz.boxes.values()) {
      this.scene.remove(helper);
    }
    this.debugViz.boxes.clear();
    this.state = null;
  }

  private updateDebugViz(desiredKeys: Set<string>, toLoad: string[]) {
    const dv = this.debugViz;
    const s = this.state!;

    if (!dv.enabled) {
      if (dv.boxes.size > 0) {
        for (const helper of dv.boxes.values()) this.scene.remove(helper);
        dv.boxes.clear();
      }
      return;
    }

    for (const [key, helper] of dv.boxes) {
      if (!desiredKeys.has(key) && !s.loadedKeys.has(key)) {
        this.scene.remove(helper);
        dv.boxes.delete(key);
      }
    }

    const toLoadSet = new Set(toLoad);
    for (const key of desiredKeys) {
      const isLoaded = s.loadedKeys.has(key);
      const isPending = toLoadSet.has(key);
      const color = isLoaded ? 0x00ff00 : isPending ? 0xffff00 : 0xff0000;
      const existing = dv.boxes.get(key);
      if (existing) {
        (existing.material as THREE.LineBasicMaterial).color.setHex(color);
      } else {
        const { min, max } = nodeBounds(key, s.rootMin, s.rootMax);
        const box3 = new THREE.Box3(
          new THREE.Vector3(...min),
          new THREE.Vector3(...max),
        );
        const helper = new THREE.Box3Helper(box3, new THREE.Color(color));
        this.scene.add(helper);
        dv.boxes.set(key, helper);
      }
    }
  }
}
