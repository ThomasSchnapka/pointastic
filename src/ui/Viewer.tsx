import { useEffect, useRef, forwardRef, useImperativeHandle } from "react";
import { PointCloudScene, INSET_SIZE } from "../render/PointCloudScene";
import type { DebugInfo, ColorMode } from "../render/PointCloudScene";
import type { RampName } from "../core/colorRamps";

export type { DebugInfo, ColorMode };

export interface ViewerHandle {
  loadPoints(positions: Float32Array, rgbColors?: Float32Array): void;
  initCopc(
    mins: [number, number, number],
    maxs: [number, number, number],
    cube: [number, number, number, number, number, number],
    hasRgb: boolean,
    nodeIndex: Record<string, number>,
  ): void;
  appendChunk(
    key: string,
    gen: number,
    positions: Float32Array,
    colors: Float32Array | null,
    pointCount: number,
  ): void;
  setNodeRequestHandler(
    fn: ((keys: string[], gen: number) => void) | null,
  ): void;
  setPointSize(size: number): void;
  setColorMode(mode: ColorMode): void;
  setColorRamp(ramp: RampName): void;
  setZRange(minZ: number, maxZ: number): void;
  getHistogram(): { bins: Uint32Array; zMin: number; zMax: number } | null;
  setMeasureMode(enabled: boolean): void;
  setNavMode(mode: "orbit" | "fly"): void;
  getDebugInfo(): DebugInfo | null;
  setNodeDebugViz(enabled: boolean): void;
  setPointBudget(budget: number): void;
  setEdl(enabled: boolean): void;
  setCrossSectionMode(enabled: boolean): void;
  resetCrossSection(): void;
}

const Viewer = forwardRef<ViewerHandle>((_, ref) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const insetRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PointCloudScene | null>(null);

  useImperativeHandle(ref, () => ({
    loadPoints: (...args) => sceneRef.current?.loadPoints(...args),
    initCopc: (...args) => sceneRef.current?.initCopc(...args),
    appendChunk: (...args) => sceneRef.current?.appendChunk(...args),
    setNodeRequestHandler: (fn) => sceneRef.current?.setNodeRequestHandler(fn),
    setPointSize: (s) => sceneRef.current?.setPointSize(s),
    setColorMode: (m) => sceneRef.current?.setColorMode(m),
    setColorRamp: (r) => sceneRef.current?.setColorRamp(r),
    setZRange: (min, max) => sceneRef.current?.setZRange(min, max),
    getHistogram: () => sceneRef.current?.getHistogram() ?? null,
    setMeasureMode: (e) => sceneRef.current?.setMeasureMode(e),
    setNavMode: (m) => sceneRef.current?.setNavMode(m),
    getDebugInfo: () => sceneRef.current?.getDebugInfo() ?? null,
    setNodeDebugViz: (e) => sceneRef.current?.setNodeDebugViz(e),
    setPointBudget: (b) => sceneRef.current?.setPointBudget(b),
    setEdl: (e) => sceneRef.current?.setEdl(e),
    setCrossSectionMode: (e) => sceneRef.current?.setCrossSectionMode(e),
    resetCrossSection: () => sceneRef.current?.resetCrossSection(),
  }));

  useEffect(() => {
    const mount = mountRef.current!;
    const inset = insetRef.current!;
    sceneRef.current = new PointCloudScene(mount, inset);
    return () => {
      sceneRef.current?.dispose(mount, inset);
      sceneRef.current = null;
    };
  }, []);

  return (
    <div style={{ width: "100%", height: "100%", position: "relative" }}>
      <div ref={mountRef} style={{ width: "100%", height: "100%" }} />
      <div
        ref={insetRef}
        style={{
          position: "absolute",
          bottom: 24,
          right: 24,
          width: INSET_SIZE,
          height: INSET_SIZE,
          pointerEvents: "none",
        }}
      />
    </div>
  );
});

export default Viewer;
