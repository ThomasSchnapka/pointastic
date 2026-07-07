import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FlyControls } from "./navigation/flyControls";
import { createPointMaterial, setMaterialRamp } from "./pointMaterial";
import type { ColorMode } from "./pointMaterial";
import type { RampName } from "../core/colorRamps";
import { EdlPass } from "./edl";
import { extractFrustumPlanes } from "./frustum";
import { percentileRange } from "../core/utils";
import { ClipPlaneGizmo } from "./ClipPlaneGizmo";
import { LodManager } from "./LodManager";

export type { ColorMode };

export const INSET_SIZE = 140;
const LOD_INTERVAL_MS = 200;
const HIST_BINS = 256;

export interface DebugInfo {
  pos: [number, number, number];
  navMode: "orbit" | "fly";
  baseSpeed: number;
  effectiveSpeed: number;
  activeKeys: string[];
  fps: number;
  lod: { loaded: number; rendered: number; gen: number } | null;
}

function makeDistLabel(
  text: string,
  pos: THREE.Vector3,
  radius: number,
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(0, 0, 256, 64);
  ctx.font = "bold 34px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffff00";
  ctx.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, depthTest: false }),
  );
  sprite.position.copy(pos);
  sprite.scale.set(radius * 0.4, radius * 0.1, 1);
  return sprite;
}

function makeMarker(pos: THREE.Vector3, radius: number): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius * 0.012, 8, 8);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffff00,
    depthTest: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(pos);
  return mesh;
}

export class PointCloudScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private fly: FlyControls | null = null;
  private navMode: "orbit" | "fly" = "orbit";
  private lasPoints: THREE.Points | null = null;
  private material: THREE.ShaderMaterial | null = null;

  private hist: { bins: Uint32Array; zMin: number; zMax: number } | null = null;

  private insetRenderer: THREE.WebGLRenderer;
  private insetScene: THREE.Scene;
  private insetCamera: THREE.PerspectiveCamera;

  private lod: LodManager;
  private lodLastCheck = 0;

  private clipGizmo: ClipPlaneGizmo;
  private clipEnabled = false;

  private measure = {
    enabled: false,
    pickA: null as THREE.Vector3 | null,
    overlays: [] as THREE.Object3D[],
  };

  private edl: EdlPass;

  private prevCam: {
    x: number;
    y: number;
    z: number;
    qx: number;
    qy: number;
    qz: number;
    qw: number;
  } | null = null;
  private fps = 0;
  private animId = 0;
  private pointerDown = { x: 0, y: 0 };
  private _lastTime = 0;
  private _frameCount = 0;
  private _fpsAccum = 0;

  constructor(mountEl: HTMLDivElement, insetEl: HTMLDivElement) {
    const w = mountEl.clientWidth;
    const h = mountEl.clientHeight;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x080808);

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 1000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(0, -5, 5);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;

    this.insetRenderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });
    this.insetRenderer.setSize(INSET_SIZE, INSET_SIZE);
    this.insetRenderer.setPixelRatio(window.devicePixelRatio);
    insetEl.appendChild(this.insetRenderer.domElement);

    this.insetScene = new THREE.Scene();
    this.insetCamera = new THREE.PerspectiveCamera(70, 1, 0.1, 10);
    this.insetCamera.up.set(0, 0, 1);
    this.insetCamera.position.set(0, 0, 2);

    this.edl = new EdlPass(w, h);

    this.lod = new LodManager(
      this.scene,
      this.camera,
      this.renderer,
      () => this.material,
    );

    this.clipGizmo = new ClipPlaneGizmo(
      this.scene,
      this.camera,
      this.renderer.domElement,
      () => this.getSceneBounds()?.radius ?? 10,
      () => this.applyClipPlane(),
    );

    this.buildInsetAxes();

    this.renderer.localClippingEnabled = true;

    this.renderer.domElement.addEventListener(
      "pointerdown",
      this.onPointerDown,
      { capture: true },
    );
    this.renderer.domElement.addEventListener(
      "pointermove",
      this.onPointerMove,
      { capture: true },
    );
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp, {
      capture: true,
    });
    window.addEventListener("resize", this.onResize);

    this.animate();
  }

  private buildInsetAxes() {
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([
          0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0.8,
        ]),
        3,
      ),
    );
    axisGeo.setAttribute(
      "color",
      new THREE.BufferAttribute(
        new Float32Array([
          1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1,
        ]),
        3,
      ),
    );
    const axisMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      depthTest: false,
      linewidth: 2,
    });
    this.insetScene.add(new THREE.LineSegments(axisGeo, axisMat));

    const makeLabel = (text: string, color: string, pos: THREE.Vector3Like) => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      ctx.font = "bold 44px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      ctx.fillText(text, 32, 32);
      const tex = new THREE.CanvasTexture(canvas);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, depthTest: false }),
      );
      sprite.position.set(pos.x, pos.y, pos.z);
      sprite.scale.set(0.38, 0.38, 0.38);
      this.insetScene.add(sprite);
    };
    makeLabel("X", "#ff0000", { x: 0.95, y: 0, z: 0 });
    makeLabel("Y", "#00ff00", { x: 0, y: 0.95, z: 0 });
    makeLabel("Z", "#0000ff", { x: 0, y: 0, z: 0.95 });
  }

  private getSceneBounds(): THREE.Sphere | null {
    if (this.lod.active) return this.lod.sceneBounds;
    return this.lasPoints?.geometry.boundingSphere ?? null;
  }

  private resetCamera() {
    const sphere = this.getSceneBounds();
    if (!sphere) return;
    const r = sphere.radius;
    this.camera.position
      .copy(sphere.center)
      .addScaledVector(new THREE.Vector3(0, -1, 0.5).normalize(), r * 2.5);
    this.camera.near = r * 0.001;
    this.camera.far = r * 10;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(sphere.center);
    this.controls.update();
  }

  private clearMeasure() {
    for (const obj of this.measure.overlays) this.scene.remove(obj);
    this.measure.overlays = [];
    this.measure.pickA = null;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDown = { x: e.clientX, y: e.clientY };
    if (this.clipEnabled) this.clipGizmo.onPointerDown(e, this.controls);
  };

  private onPointerMove = (e: PointerEvent) => {
    this.clipGizmo.onPointerMove(e);
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.clipGizmo.onPointerUp(this.controls, this.measure.enabled)) return;
    if (!this.measure.enabled) return;

    const dx = e.clientX - this.pointerDown.x;
    const dy = e.clientY - this.pointerDown.y;
    if (dx * dx + dy * dy > 25) return;

    const sphere = this.getSceneBounds();
    if (!sphere) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );

    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);

    const threshold = sphere.radius * 0.01;
    let bestDist = Infinity;
    let bestPt: THREE.Vector3 | null = null;
    const pt = new THREE.Vector3();

    if (this.lasPoints) {
      const positions = this.lasPoints.geometry.attributes
        .position as THREE.BufferAttribute;
      const dr = this.lasPoints.geometry.drawRange;
      const count =
        dr.count === Infinity ? positions.count : dr.start + dr.count;
      for (let i = 0; i < count; i++) {
        pt.fromBufferAttribute(positions, i);
        const d = ray.ray.distanceToPoint(pt);
        if (d < threshold && d < bestDist) {
          bestDist = d;
          bestPt = pt.clone();
        }
      }
    }

    this.lod.iterateNodePositions((positions) => {
      for (let i = 0; i < positions.count; i++) {
        pt.fromBufferAttribute(positions, i);
        const d = ray.ray.distanceToPoint(pt);
        if (d < threshold && d < bestDist) {
          bestDist = d;
          bestPt = pt.clone();
        }
      }
    });

    if (!bestPt) return;

    if (!this.measure.pickA) {
      this.clearMeasure();
      const marker = makeMarker(bestPt, sphere.radius);
      this.scene.add(marker);
      this.measure.overlays.push(marker);
      this.measure.pickA = bestPt;
    } else {
      const A = this.measure.pickA;
      const B = bestPt;
      const dist = A.distanceTo(B);

      const markerB = makeMarker(B, sphere.radius);
      this.scene.add(markerB);
      this.measure.overlays.push(markerB);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([A, B]);
      const lineMat = new THREE.LineBasicMaterial({
        color: 0xffff00,
        depthTest: false,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      this.scene.add(line);
      this.measure.overlays.push(line);

      const mid = A.clone().lerp(B, 0.5);
      const label = makeDistLabel(`${dist.toFixed(3)} m`, mid, sphere.radius);
      this.scene.add(label);
      this.measure.overlays.push(label);

      this.measure.pickA = null;
    }
  };

  private onResize = () => {
    const el = this.renderer.domElement.parentElement!;
    const w = el.clientWidth;
    const h = el.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.edl.setSize(w, h);
  };

  private animate = () => {
    this.animId = requestAnimationFrame(this.animate);
    const now = performance.now();

    if (!this._lastTime) this._lastTime = now;
    const dt = Math.min((now - this._lastTime) / 1000, 0.1);
    this._lastTime = now;
    this._fpsAccum += dt;
    this._frameCount++;
    if (this._fpsAccum >= 0.5) {
      this.fps = Math.round(this._frameCount / this._fpsAccum);
      this._frameCount = 0;
      this._fpsAccum = 0;
    }

    if (this.navMode === "fly") this.fly?.update(dt);
    else this.controls.update();

    if (this.lod.active && now - this.lodLastCheck > LOD_INTERVAL_MS) {
      const prev = this.prevCam;
      const q = this.camera.quaternion;
      const camMoved =
        !prev ||
        Math.abs(prev.x - this.camera.position.x) > 0.0001 ||
        Math.abs(prev.y - this.camera.position.y) > 0.0001 ||
        Math.abs(prev.z - this.camera.position.z) > 0.0001 ||
        Math.abs(prev.qx - q.x) > 0.0001 ||
        Math.abs(prev.qy - q.y) > 0.0001 ||
        Math.abs(prev.qz - q.z) > 0.0001 ||
        Math.abs(prev.qw - q.w) > 0.0001;

      if (!camMoved) {
        this.renderFrame();
        return;
      }

      this.prevCam = {
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
      };
      this.lodLastCheck = now;
      this.camera.updateMatrixWorld();
      this.lod.tick(extractFrustumPlanes(this.camera));
    }

    this.clipGizmo.updateTransform();
    this.renderFrame();
  };

  private renderFrame() {
    if (this.edl.enabled) {
      this.edl.render(this.renderer, this.scene, this.camera);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.insetCamera.position
      .copy(this.camera.position)
      .sub(this.controls.target)
      .normalize()
      .multiplyScalar(2);
    this.insetCamera.lookAt(0, 0, 0);
    this.insetRenderer.render(this.insetScene, this.insetCamera);
  }

  private applyClipPlane() {
    if (!this.material) return;
    this.material.clippingPlanes = this.clipEnabled
      ? [this.clipGizmo.plane]
      : [];
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  loadPoints(positions: Float32Array, rgbColors?: Float32Array) {
    this.clearMeasure();
    this.lod.clear();
    this.material?.dispose();
    this.material = null;

    if (this.lasPoints) {
      this.lasPoints.geometry.dispose();
      this.scene.remove(this.lasPoints);
      this.lasPoints = null;
    }

    let minX = Infinity,
      maxX = -Infinity;
    let minY = Infinity,
      maxY = -Infinity;
    let minZ = Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i] < minX) minX = positions[i];
      if (positions[i] > maxX) maxX = positions[i];
      if (positions[i + 1] < minY) minY = positions[i + 1];
      if (positions[i + 1] > maxY) maxY = positions[i + 1];
      if (positions[i + 2] < minZ) minZ = positions[i + 2];
      if (positions[i + 2] > maxZ) maxZ = positions[i + 2];
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] -= cx;
      positions[i + 1] -= cy;
      positions[i + 2] -= cz;
    }
    minZ -= cz;
    maxZ -= cz;

    const hist = new Uint32Array(HIST_BINS);
    this.lod.accumHistogram(hist, positions, minZ, maxZ);
    const [p2, p98] = percentileRange(hist, 0.02, 0.98);
    const pMinZ = minZ + p2 * (maxZ - minZ);
    const pMaxZ = minZ + p98 * (maxZ - minZ);
    this.hist = { bins: hist, zMin: minZ, zMax: maxZ };

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    if (rgbColors)
      geometry.setAttribute("color", new THREE.BufferAttribute(rgbColors, 3));
    geometry.computeBoundingSphere();

    const h = this.renderer.domElement.clientHeight;
    this.material = createPointMaterial(pMinZ, pMaxZ, h);
    const points = new THREE.Points(geometry, this.material);
    this.scene.add(points);
    this.lasPoints = points;

    this.resetCamera();
    if (this.fly && points.geometry.boundingSphere) {
      this.fly.sceneCenter.copy(points.geometry.boundingSphere.center);
    }
  }

  initCopc(
    mins: [number, number, number],
    maxs: [number, number, number],
    cube: [number, number, number, number, number, number],
    _hasRgb: boolean,
    nodeIndex: Record<string, number>,
  ) {
    this.clearMeasure();
    this.material?.dispose();
    this.material = null;

    if (this.lasPoints) {
      this.lasPoints.geometry.dispose();
      this.scene.remove(this.lasPoints);
      this.lasPoints = null;
    }

    const { sceneBounds, copcMinZ, copcMaxZ } = this.lod.init(
      mins,
      maxs,
      cube,
      nodeIndex,
    );

    this.hist = {
      bins: new Uint32Array(HIST_BINS),
      zMin: copcMinZ,
      zMax: copcMaxZ,
    };

    const h = this.renderer.domElement.clientHeight;
    this.material = createPointMaterial(copcMinZ, copcMaxZ, h);

    this.lodLastCheck = 0;

    this.resetCamera();
    if (this.fly) this.fly.sceneCenter.copy(sceneBounds.center);
  }

  appendChunk(
    key: string,
    gen: number,
    positions: Float32Array,
    colors: Float32Array | null,
    _pointCount: number,
  ) {
    if (!this.hist) return;
    const { bins, zMin, zMax } = this.hist;
    this.lod.appendChunk(key, gen, positions, colors, (p) =>
      this.lod.accumHistogram(bins, p, zMin, zMax),
    );
  }

  setNodeRequestHandler(fn: ((keys: string[], gen: number) => void) | null) {
    this.lod.setNodeRequestHandler(fn);
  }

  setPointSize(size: number) {
    if (this.material) this.material.uniforms.pointSize.value = size;
  }

  setColorMode(mode: ColorMode) {
    if (this.material)
      this.material.uniforms.mode.value = mode === "rgb" ? 1 : 0;
  }

  setColorRamp(ramp: RampName) {
    if (this.material) setMaterialRamp(this.material, ramp);
  }

  setZRange(minZ: number, maxZ: number) {
    if (this.material) {
      this.material.uniforms.minZ.value = minZ;
      this.material.uniforms.maxZ.value = maxZ;
    }
  }

  getHistogram(): { bins: Uint32Array; zMin: number; zMax: number } | null {
    return this.hist;
  }

  setMeasureMode(enabled: boolean) {
    this.measure.enabled = enabled;
    if (!enabled) this.clearMeasure();
    this.controls.enabled = !enabled;
  }

  setNavMode(mode: "orbit" | "fly") {
    this.navMode = mode;
    if (mode === "fly") {
      this.controls.enabled = false;
      if (!this.fly) {
        this.fly = new FlyControls(this.camera, this.renderer.domElement);
        const sphere = this.getSceneBounds();
        if (sphere) this.fly.sceneCenter.copy(sphere.center);
      }
    } else {
      this.controls.enabled = !this.measure.enabled;
      if (this.fly) {
        this.fly.dispose();
        this.fly = null;
      }
    }
  }

  setPointBudget(budget: number) {
    this.lod.setPointBudget(budget);
  }

  setEdl(enabled: boolean) {
    this.edl.enabled = enabled;
  }

  setCrossSectionMode(enabled: boolean) {
    this.clipEnabled = enabled;
    if (enabled) {
      this.clipGizmo.enable();
    } else {
      this.clipGizmo.disable();
      this.controls.enabled = !this.measure.enabled;
    }
  }

  resetCrossSection() {
    if (this.clipEnabled) this.clipGizmo.reset();
  }

  setNodeDebugViz(enabled: boolean) {
    this.lod.setDebugViz(enabled);
  }

  getDebugInfo(): DebugInfo | null {
    const p = this.camera.position;
    return {
      pos: [p.x, p.y, p.z],
      navMode: this.navMode,
      baseSpeed: this.fly
        ? this.camera.position.distanceTo(this.fly.sceneCenter)
        : 0,
      effectiveSpeed: this.fly?.effectiveSpeed() ?? 0,
      activeKeys: this.fly ? [...this.fly.keys] : [],
      fps: this.fps,
      lod: this.lod.getDebugStats(),
    };
  }

  dispose(mountEl: HTMLDivElement, insetEl: HTMLDivElement) {
    cancelAnimationFrame(this.animId);
    window.removeEventListener("resize", this.onResize);
    this.renderer.domElement.removeEventListener(
      "pointerdown",
      this.onPointerDown,
      { capture: true },
    );
    this.renderer.domElement.removeEventListener(
      "pointermove",
      this.onPointerMove,
      { capture: true },
    );
    this.renderer.domElement.removeEventListener(
      "pointerup",
      this.onPointerUp,
      { capture: true },
    );
    this.fly?.dispose();
    this.controls.dispose();
    this.lasPoints?.geometry.dispose();
    this.material?.dispose();
    this.lod.clear();
    this.edl.dispose();
    this.renderer.dispose();
    mountEl.removeChild(this.renderer.domElement);
    this.insetRenderer.dispose();
    insetEl.removeChild(this.insetRenderer.domElement);
  }
}
