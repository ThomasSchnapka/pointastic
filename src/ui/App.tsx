import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Ruler,
  ChevronLeft,
  ChevronRight,
  TriangleAlert,
  FileUp,
  Share2,
  SquaresSubtract,
  Activity,
} from "lucide-react";
import type { DebugInfo } from "./Viewer";
import Viewer from "./Viewer";
import type { ViewerHandle } from "./Viewer";
import useDropZone from "./useDropZone";
import {
  parseHeader,
  parsePoints,
  parseColors,
} from "../core/loaders/parseLas";
import { parsePly } from "../core/loaders/parsePly";
import type { ColorMode } from "./Viewer";
import { RAMP_NAMES, buildLut } from "../core/colorRamps";
import type { RampName } from "../core/colorRamps";
import { percentileRange } from "../core/utils";
import GithubIcon from "./icons/GithubIcon";

const MAX_POINTS = 5_000_000;
const TOP_BAR_HEIGHT = 48;
const SIDEBAR_WIDTH = 220;
const POINT_SIZE_MIN = 0.005;
const POINT_SIZE_MAX = 0.2;
const POINT_SIZE_FACTOR = 1.3;
const POINT_SIZE_DEFAULT = 0.05;

// ─── Styles ───────────────────────────────────────────────────────────────────

const s: Record<string, React.CSSProperties> = {
  root: {
    width: "100%",
    height: "100%",
    display: "flex",
    flexDirection: "column",
  },
  topBar: {
    height: TOP_BAR_HEIGHT,
    flexShrink: 0,
    background: "#111",
    borderBottom: "1px solid #2a2a2a",
    display: "flex",
    alignItems: "center",
    padding: "0 16px",
    gap: 8,
  },
  appName: { color: "#fff", fontWeight: 600, fontSize: 15, flex: 1 },
  btn: {
    width: 36,
    height: 36,
    background: "rgba(255,255,255,0.1)",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 6,
    color: "#fff",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  canvasArea: { flex: 1, position: "relative" },
  sidebar: {
    position: "absolute",
    top: 0,
    left: 0,
    width: SIDEBAR_WIDTH,
    height: "100%",
    background: "rgba(22,22,22,0.92)",
    borderRight: "1px solid #2a2a2a",
    padding: "16px 12px",
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  sectionLabel: {
    color: "#888",
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: 1,
    marginBottom: 10,
  },
  sectionRows: { display: "flex", flexDirection: "column", gap: 8 },
  sectionRow: { display: "flex", alignItems: "center", gap: 8 },
  rowLabel: { color: "#ccc", fontSize: 13, flex: 1 },
  numericValue: {
    color: "#fff",
    fontSize: 12,
    minWidth: 36,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  metaRows: { display: "flex", flexDirection: "column", gap: 6 },
  metaFilename: { fontSize: 12, wordBreak: "break-all" },
  metaCount: { color: "#999", fontSize: 12 },
  metaBounds: {
    color: "#999",
    fontSize: 11,
    marginTop: 4,
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  metaAxis: { color: "#666", minWidth: 12, display: "inline-block" },
  collapseBtn: {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    width: 16,
    height: 48,
    background: "#2a2a2a",
    border: "1px solid #3a3a3a",
    borderLeft: "none",
    borderRadius: "0 4px 4px 0",
    color: "#888",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  dialogBackdrop: {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  dialog: {
    background: "#1a1a1a",
    border: "1px solid #2a2a2a",
    borderRadius: 12,
    padding: "24px 28px",
    color: "#ccc",
    fontSize: 14,
    maxWidth: 420,
    width: "100%",
    textAlign: "center",
    lineHeight: 1.6,
    pointerEvents: "auto",
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  dialogDismiss: {
    alignSelf: "center",
    background: "rgba(255,255,255,0.08)",
    border: "1px solid #3a3a3a",
    borderRadius: 6,
    color: "#aaa",
    padding: "5px 18px",
    cursor: "pointer",
    fontSize: 12,
  },
  dialogMono: {
    background: "#111",
    border: "1px solid #222",
    borderRadius: 6,
    padding: "8px 10px",
    fontSize: 11,
    color: "#888",
    fontFamily: "monospace",
    wordBreak: "break-all",
    textAlign: "left",
  },
};

// ─── Histogram ────────────────────────────────────────────────────────────────

// Injected once at module load — pseudo-element styles can't be written inline
(() => {
  const el = document.createElement("style");
  el.textContent = `
    .z-range-input { -webkit-appearance: none; appearance: none; position: absolute;
      width: 100%; height: 100%; background: transparent; pointer-events: none; outline: none; margin: 0; padding: 0; }
    .z-range-input::-webkit-slider-thumb { -webkit-appearance: none; appearance: none;
      width: 14px; height: 14px; border-radius: 50%; background: #5af; cursor: pointer;
      pointer-events: all; border: 2px solid #111; }
    .z-range-input::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%;
      background: #5af; cursor: pointer; pointer-events: all; border: 2px solid #111; box-sizing: border-box; }
    .z-range-input::-webkit-slider-runnable-track { background: transparent; }
    .z-range-input::-moz-range-track { background: transparent; }
  `;
  document.head.appendChild(el);
})();

function ZHistogram({
  hist,
  zRange,
  zMin,
  zMax,
  onZRangeChange,
  ramp,
}: {
  hist: Uint32Array;
  zRange: [number, number];
  zMin: number;
  zMax: number;
  onZRangeChange: (r: [number, number]) => void;
  ramp: RampName;
}) {
  const W = 196,
    H = 56,
    BINS = hist.length;
  const span = zMax - zMin;
  const maxBin = Math.max(1, ...hist);
  const lut = buildLut(ramp, BINS);

  const loFrac = span > 0 ? (zRange[0] - zMin) / span : 0;
  const hiFrac = span > 0 ? (zRange[1] - zMin) / span : 1;

  const barW = W / BINS;
  const bars = Array.from(hist, (v, i) => {
    const bh = (v / maxBin) * H;
    const binFrac = i / (BINS - 1);
    const t = Math.max(
      0,
      Math.min(1, (binFrac - loFrac) / Math.max(hiFrac - loFrac, 1e-6)),
    );
    const li = Math.min(BINS - 1, Math.floor(t * (BINS - 1)));
    const r = Math.round(lut[li * 3 + 0] * 255);
    const g = Math.round(lut[li * 3 + 1] * 255);
    const b = Math.round(lut[li * 3 + 2] * 255);
    return (
      <rect
        key={i}
        x={i * barW}
        y={H - bh}
        width={Math.max(barW - 0.5, 0.5)}
        height={bh}
        fill={`rgb(${r},${g},${b})`}
      />
    );
  });
  const loX = loFrac * W;
  const hiX = hiFrac * W;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <svg
        width={W}
        height={H}
        style={{
          display: "block",
          borderRadius: 3,
          background: "#111",
          overflow: "visible",
        }}
      >
        {bars}
        <rect x={0} y={0} width={loX} height={H} fill="rgba(0,0,0,0.55)" />
        <rect
          x={hiX}
          y={0}
          width={W - hiX}
          height={H}
          fill="rgba(0,0,0,0.55)"
        />
        <line x1={loX} y1={0} x2={loX} y2={H} stroke="#fff" strokeWidth={1.5} />
        <line x1={hiX} y1={0} x2={hiX} y2={H} stroke="#fff" strokeWidth={1.5} />
      </svg>
      {/* stacked dual-range slider */}
      <div style={{ position: "relative", height: 20, width: W }}>
        <div
          style={{
            position: "absolute",
            top: "50%",
            transform: "translateY(-50%)",
            width: "100%",
            height: 4,
            background: "#333",
            borderRadius: 2,
          }}
        />
        <div
          style={{
            position: "absolute",
            top: "50%",
            transform: "translateY(-50%)",
            left: `${loFrac * 100}%`,
            width: `${(hiFrac - loFrac) * 100}%`,
            height: 4,
            background: "#5af",
            borderRadius: 2,
          }}
        />
        <input
          type="range"
          className="z-range-input"
          min={0}
          max={1}
          step={0.001}
          value={loFrac}
          style={{ zIndex: loFrac >= hiFrac ? 2 : 1 }}
          onChange={(e) => {
            const v = Math.min(parseFloat(e.target.value), hiFrac - 0.01);
            onZRangeChange([zMin + v * span, zRange[1]]);
          }}
        />
        <input
          type="range"
          className="z-range-input"
          min={0}
          max={1}
          step={0.001}
          value={hiFrac}
          style={{ zIndex: loFrac >= hiFrac ? 1 : 2 }}
          onChange={(e) => {
            const v = Math.max(parseFloat(e.target.value), loFrac + 0.01);
            onZRangeChange([zRange[0], zMin + v * span]);
          }}
        />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <div style={{ color: "#aaa", fontSize: 10 }}>
          {zRange[0].toFixed(2)}
        </div>
        <div style={{ color: "#aaa", fontSize: 10 }}>
          {zRange[1].toFixed(2)}
        </div>
      </div>
    </div>
  );
}

// ─── ToolHud ──────────────────────────────────────────────────────────────────

function ToolHud({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: { label: string; onClick: () => void }[];
}) {
  return (
    <div
      style={{
        background: "rgba(0,0,0,0.6)",
        color: "#fff",
        fontSize: 11,
        padding: "8px 12px",
        borderRadius: 4,
        lineHeight: 1.7,
        userSelect: "none",
        maxWidth: 220,
      }}
    >
      <div
        style={{
          fontWeight: 600,
          marginBottom: 2,
          color: "#ccc",
          fontSize: 11,
        }}
      >
        {title}
      </div>
      <div
        style={{
          color: "#aaa",
          marginBottom: actions?.length ? 8 : 0,
          whiteSpace: "pre-line",
        }}
      >
        {description}
      </div>
      {actions?.map((a, i) => (
        <button
          key={i}
          onClick={a.onClick}
          style={{
            display: "block",
            width: "100%",
            marginTop: i > 0 ? 4 : 0,
            background: "rgba(255,255,255,0.1)",
            border: "1px solid rgba(255,255,255,0.2)",
            borderRadius: 4,
            color: "#ddd",
            cursor: "pointer",
            fontSize: 11,
            padding: "4px 8px",
            textAlign: "left",
          }}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const viewerRef = useRef<ViewerHandle>(null);
  const [pointSize, setPointSize] = useState(POINT_SIZE_DEFAULT);
  const [colorMode, setColorMode] = useState<ColorMode>("height");
  const [measuring, setMeasuring] = useState(false);
  const [crossSection, setCrossSection] = useState(false);
  const [navMode, setNavMode] = useState<"orbit" | "fly">("orbit");
  const [debug, setDebug] = useState<DebugInfo | null>(null);
  const [nodeDebugViz, setNodeDebugViz] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [edl, setEdlState] = useState(true);
  const [colorRamp, setColorRamp] = useState<RampName>("viridis");
  const [histogram, setHistogram] = useState<{
    bins: Uint32Array;
    zMin: number;
    zMax: number;
  } | null>(null);
  const [zRange, setZRange] = useState<[number, number] | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [fileMeta, setFileMeta] = useState<{
    name: string;
    count: number;
    bounds: [number, number, number, number, number, number];
  } | null>(null);
  const [notice, setNotice] = useState<React.ReactNode>(null);
  const [progress, setProgress] = useState<{
    loaded: number;
    total: number;
  } | null>(null);
  const [hasRgb, setHasRgb] = useState(false);
  const [showLanding, setShowLanding] = useState(true);
  const [urlInput, setUrlInput] = useState(
    "https://s3.amazonaws.com/hobu-lidar/autzen-classified.copc.laz",
  );
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copcWorkerRef = useRef<Worker | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setDebug(viewerRef.current?.getDebugInfo() ?? null);
      const hist = viewerRef.current?.getHistogram() ?? null;
      setHistogram(
        hist ? { bins: hist.bins, zMin: hist.zMin, zMax: hist.zMax } : null,
      );
    }, 200);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const u = new URLSearchParams(window.location.search).get("url");
    if (u) loadCopcSource(u, u.split("/").pop() ?? u);
  }, []);

  useEffect(() => {
    if (!histogram || zRange !== null) return;
    const { bins, zMin, zMax } = histogram;
    const [lo, hi] = percentileRange(bins, 0.02, 0.98);
    const pMin = zMin + lo * (zMax - zMin);
    const pMax = zMin + hi * (zMax - zMin);
    setZRange([pMin, pMax]);
    viewerRef.current?.setZRange(pMin, pMax);
  }, [histogram, zRange]);

  function changePointSize(direction: 1 | -1) {
    setPointSize((prev) => {
      const next = Math.min(
        POINT_SIZE_MAX,
        Math.max(
          POINT_SIZE_MIN,
          direction === 1 ? prev * POINT_SIZE_FACTOR : prev / POINT_SIZE_FACTOR,
        ),
      );
      viewerRef.current?.setPointSize(next);
      return next;
    });
  }

  function toggleMeasure() {
    setMeasuring((prev) => {
      const next = !prev;
      viewerRef.current?.setMeasureMode(next);
      return next;
    });
  }

  function toggleCrossSection() {
    setCrossSection((prev) => {
      const next = !prev;
      viewerRef.current?.setCrossSectionMode(next);
      return next;
    });
  }

  function loadCopcSource(source: File | string, displayName: string) {
    copcWorkerRef.current?.terminate();
    setNotice("Loading COPC…");
    setProgress(null);
    setShowLanding(false);
    setRemoteUrl(typeof source === "string" ? source : null);
    setHistogram(null);
    setZRange(null);
    setHasRgb(false);
    const worker = new Worker(
      new URL("../workers/copc.worker.ts", import.meta.url),
      { type: "module" },
    );
    copcWorkerRef.current = worker;
    let loadedNodes = 0;
    let currentGen = 0;

    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === "error") {
        worker.terminate();
        setNotice(`Failed to load COPC: ${msg.error}`);
        setProgress(null);
        return;
      }
      if (msg.type === "ready") {
        const { meta, nodeIndex } = msg;
        const { totalPoints, mins, maxs, cube, hasRgb } = meta;
        setHasRgb(hasRgb);
        setColorMode("height");
        setFileMeta({
          name: displayName,
          count: totalPoints,
          bounds: [mins[0], mins[1], mins[2], maxs[0], maxs[1], maxs[2]],
        });
        viewerRef.current?.initCopc(mins, maxs, cube, hasRgb, nodeIndex);
        viewerRef.current?.setColorMode("height");
        viewerRef.current?.setNodeRequestHandler((keys, gen) => {
          if (gen !== currentGen) {
            currentGen = gen;
            loadedNodes = 0;
          }
          worker.postMessage({ type: "cancel" });
          if (keys.length > 0) {
            setProgress({
              loaded: loadedNodes,
              total: loadedNodes + keys.length,
            });
            worker.postMessage({ type: "fetch", keys, gen });
          }
        });
        setNotice(null);
        return;
      }
      const scheduleProgressHide = () => {
        if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
        progressTimerRef.current = setTimeout(() => setProgress(null), 1000);
      };
      if (msg.type === "chunk") {
        const {
          key,
          gen,
          chunk: { positions, colors, pointCount },
        } = msg;
        viewerRef.current?.appendChunk(key, gen, positions, colors, pointCount);
        loadedNodes++;
        scheduleProgressHide();
        return;
      }
      if (msg.type === "chunk-error") {
        console.warn(`Failed to load node ${msg.key}: ${msg.error}`);
        loadedNodes++;
        scheduleProgressHide();
        return;
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      setNotice(`Failed to load COPC: ${e.message}`);
      setProgress(null);
    };
    worker.postMessage({ type: "init", source });
  }

  function detectFormat(file: File): "copc" | "las" | "ply" | null {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".copc.laz")) return "copc";
    if (lower.endsWith(".las") || lower.endsWith(".laz")) return "las";
    if (lower.endsWith(".ply")) return "ply";
    return null;
  }

  const onFile = useCallback((file: File) => {
    setNotice(null);
    setHistogram(null);
    setZRange(null);
    setHasRgb(false);
    const fmt = detectFormat(file);

    if (fmt === null) {
      setShowLanding(false);
      setNotice(
        <>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              color: "#fa0",
            }}
          >
            <TriangleAlert size={16} />
          </div>
          <div>
            Unsupported file type: <strong>{file.name}</strong>. Please drop a
            .las, .laz, .copc.laz, or .ply file.
          </div>
          <button onClick={() => setNotice(null)} style={s.dialogDismiss}>
            Dismiss
          </button>
        </>,
      );
      return;
    }

    if (fmt === "copc") {
      loadCopcSource(file, file.name);
    } else if (fmt === "ply") {
      setShowLanding(false);
      setRemoteUrl(null);
      file.arrayBuffer().then((buf) => {
        let result;
        try {
          result = parsePly(buf, MAX_POINTS);
        } catch (err) {
          setNotice(
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  color: "#fa0",
                }}
              >
                <TriangleAlert size={16} />
              </div>
              <div>Failed to parse PLY file: {String(err)}</div>
              <button onClick={() => setNotice(null)} style={s.dialogDismiss}>
                Dismiss
              </button>
            </>,
          );
          return;
        }
        const { positions, colors, pointCount, mins, maxs } = result;
        const hasColor = colors !== null && colors.some((v) => v > 0);
        setHasRgb(hasColor);
        setColorMode("height");
        setFileMeta({
          name: file.name,
          count: pointCount,
          bounds: [mins[0], mins[1], mins[2], maxs[0], maxs[1], maxs[2]],
        });
        viewerRef.current?.loadPoints(
          positions,
          hasColor ? colors! : undefined,
        );
        viewerRef.current?.setColorMode("height");
      });
    } else {
      setShowLanding(false);
      setRemoteUrl(null);
      file
        .slice(0, 512)
        .arrayBuffer()
        .then((headerBuf) => {
          const header = parseHeader(headerBuf);

          if (header.pointCount > MAX_POINTS) {
            setNotice(
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    color: "#fa0",
                  }}
                >
                  <TriangleAlert size={16} />
                </div>
                <div>
                  This file is too large to be visualized in the browser. Please
                  use a smaller LAS/LAZ file or convert it to COPC using e.g.{" "}
                  <a
                    href="https://pdal.io/en/stable/apps/tile.html"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "#7bf" }}
                  >
                    PDAL
                  </a>
                  .
                </div>
                <button onClick={() => setNotice(null)} style={s.dialogDismiss}>
                  Dismiss
                </button>
              </>,
            );
            return;
          }

          const byteLen = header.pointCount * header.pointRecordLength;
          return file
            .slice(header.offsetToPoints, header.offsetToPoints + byteLen)
            .arrayBuffer()
            .then((pointBuf) => {
              const origin: [number, number, number] = [
                (header.mins[0] + header.maxs[0]) / 2,
                (header.mins[1] + header.maxs[1]) / 2,
                (header.mins[2] + header.maxs[2]) / 2,
              ];
              const positions = parsePoints(
                pointBuf,
                header,
                header.pointCount,
                origin,
              );
              const rgb = parseColors(pointBuf, header, header.pointCount);
              const hasColor = rgb !== null && rgb.some((v) => v > 0);
              setHasRgb(hasColor);
              setColorMode("height");
              setFileMeta({
                name: file.name,
                count: header.pointCount,
                bounds: [
                  header.mins[0],
                  header.mins[1],
                  header.mins[2],
                  header.maxs[0],
                  header.maxs[1],
                  header.maxs[2],
                ],
              });
              viewerRef.current?.loadPoints(
                positions,
                hasColor ? rgb! : undefined,
              );
              viewerRef.current?.setColorMode("height");
            });
        });
    }
  }, []);

  useDropZone(onFile);

  return (
    <div style={s.root}>
      <div style={s.topBar}>
        <span style={s.appName}>Pointastic Viewer</span>
        {/* debug */}
        <button
          onClick={() => setShowDebug((prev) => !prev)}
          title="Toggle debug info"
          style={{
            ...s.btn,
            background: showDebug
              ? "rgba(100,180,255,0.35)"
              : "rgba(255,255,255,0.06)",
          }}
        >
          <Activity size={16} />
        </button>
        <button
          onClick={() =>
            window.open(
              "https://github.com/ThomasSchnapka/pointastic",
              "_blank",
              "noopener,noreferrer",
            )
          }
          title="View on GitHub"
          style={{ ...s.btn, background: "rgba(255,255,255,0.06)" }}
        >
          <GithubIcon size={16} />
        </button>
        <div
          style={{
            width: 1,
            height: 24,
            background: "rgba(255,255,255,0.12)",
            margin: "0 4px",
          }}
        />
        {/* camera */}
        <div
          style={{
            display: "flex",
            border: "1px solid rgba(255,255,255,0.2)",
            borderRadius: 6,
            overflow: "hidden",
          }}
        >
          {(["orbit", "fly"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => {
                setNavMode(mode);
                viewerRef.current?.setNavMode(mode);
              }}
              title={
                mode === "fly"
                  ? "Fly: WASD move, right-click drag to look, E/Q up/down, Shift fast"
                  : "Orbit: rotate around target"
              }
              style={{
                height: 36,
                padding: "0 12px",
                fontSize: 12,
                fontWeight: 500,
                background:
                  navMode === mode ? "rgba(100,180,255,0.35)" : "transparent",
                border: "none",
                color: navMode === mode ? "#9de" : "#aaa",
                cursor: "pointer",
                textTransform: "capitalize",
              }}
            >
              {mode}
            </button>
          ))}
        </div>
        <div
          style={{
            width: 1,
            height: 24,
            background: "rgba(255,255,255,0.12)",
            margin: "0 4px",
          }}
        />
        {/* tools */}
        <button
          onClick={toggleMeasure}
          title="Measure distance"
          style={{
            ...s.btn,
            background: measuring
              ? "rgba(100,180,255,0.35)"
              : "rgba(255,255,255,0.1)",
          }}
        >
          <Ruler size={16} />
        </button>
        <button
          onClick={toggleCrossSection}
          title="Cross-section — clip plane"
          style={{
            ...s.btn,
            background: crossSection
              ? "rgba(100,180,255,0.35)"
              : "rgba(255,255,255,0.1)",
          }}
        >
          <SquaresSubtract size={16} />
        </button>
        <button
          title={
            remoteUrl
              ? "Copy share link"
              : "Share — only available for cloud-based files"
          }
          onClick={() => {
            if (!remoteUrl) {
              setNotice(
                <>
                  <div>
                    Sharing via link is only possible with cloud-based files.
                    Load a point cloud from a URL to get a shareable link.
                  </div>
                  <button
                    onClick={() => setNotice(null)}
                    style={s.dialogDismiss}
                  >
                    Dismiss
                  </button>
                </>,
              );
              return;
            }
            const shareUrl = new URL(window.location.href);
            shareUrl.searchParams.set("url", remoteUrl);
            const shareStr = shareUrl.toString();
            navigator.clipboard.writeText(shareStr);
            setNotice(
              <>
                <div style={{ fontWeight: 600 }}>
                  Link successfully copied to clipboard!
                </div>
                <div style={s.dialogMono}>{shareStr}</div>
                <button onClick={() => setNotice(null)} style={s.dialogDismiss}>
                  Dismiss
                </button>
              </>,
            );
          }}
          style={{
            ...s.btn,
            opacity: remoteUrl ? 1 : 0.35,
            cursor: remoteUrl ? "pointer" : "default",
          }}
        >
          <Share2 size={16} />
        </button>
      </div>

      <div style={s.canvasArea}>
        <Viewer ref={viewerRef} />

        {showLanding && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(10,10,10,0.85)",
              zIndex: 10,
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 20,
                background: "#1a1a1a",
                border: "1px solid #2a2a2a",
                borderRadius: 14,
                padding: "36px 44px",
                width: 520,
              }}
            >
              <div style={{ color: "#ccc", fontSize: 16, fontWeight: 600 }}>
                Open a point cloud
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".las,.laz,.copc.laz,.ply"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onFile(f);
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                style={{
                  width: "100%",
                  padding: "24px 0",
                  background: "rgba(255,255,255,0.04)",
                  border: "1.5px dashed #3a3a3a",
                  borderRadius: 10,
                  color: "#aaa",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 13,
                }}
              >
                <FileUp size={28} strokeWidth={1.5} color="#666" />
                <span>Browse or drop a point cloud file</span>
              </button>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  width: "100%",
                }}
              >
                <div style={{ flex: 1, height: 1, background: "#2a2a2a" }} />
                <div style={{ color: "#444", fontSize: 12 }}>
                  or load from URL
                </div>
                <div style={{ flex: 1, height: 1, background: "#2a2a2a" }} />
              </div>

              <div
                style={{
                  width: "100%",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && urlInput.trim()) {
                        const u = urlInput.trim();
                        loadCopcSource(u, u.split("/").pop() ?? u);
                      }
                    }}
                    style={{
                      flex: 1,
                      background: "#111",
                      border: "1px solid #2a2a2a",
                      borderRadius: 6,
                      color: "#ddd",
                      padding: "8px 10px",
                      fontSize: 12,
                      outline: "none",
                      fontFamily: "monospace",
                    }}
                  />
                  <button
                    onClick={() => {
                      const u = urlInput.trim();
                      if (u) loadCopcSource(u, u.split("/").pop() ?? u);
                    }}
                    style={{
                      ...s.btn,
                      flexShrink: 0,
                      width: "auto",
                      padding: "0 14px",
                      fontSize: 12,
                    }}
                  >
                    Load
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {notice && (
          <div style={s.dialogBackdrop}>
            <div style={s.dialog}>{notice}</div>
          </div>
        )}

        <div
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {navMode === "fly" && (
            <ToolHud
              title="Fly mode"
              description={
                "WASD — move\nE / Q — up / down\nLeft-click drag — look\nShift — slow"
              }
            />
          )}
          {crossSection && (
            <ToolHud
              title="Cross-section"
              description="Drag the arrows in the viewport to move or tilt the clip plane."
              actions={[
                {
                  label: "Reset plane",
                  onClick: () => viewerRef.current?.resetCrossSection(),
                },
              ]}
            />
          )}
          {measuring && (
            <ToolHud
              title="Measure"
              description="Click two points in the viewport to measure the distance between them."
            />
          )}
        </div>

        {showDebug && debug && (
          <div
            style={{
              position: "absolute",
              bottom: 12,
              left: (sidebarOpen ? SIDEBAR_WIDTH : 0) + 12,
              background: "rgba(0,0,0,0.6)",
              color: "#fff",
              fontSize: 11,
              fontFamily: "monospace",
              padding: "6px 10px",
              borderRadius: 4,
              lineHeight: 1.7,
              pointerEvents: "none",
              userSelect: "none",
            }}
          >
            <div>mode: {debug.navMode}</div>
            <div>pos: {debug.pos.map((v) => v.toFixed(2)).join("  ")}</div>
            <div>
              speed: {debug.effectiveSpeed.toFixed(3)} (dist{" "}
              {debug.baseSpeed.toFixed(3)})
            </div>
            <div>
              keys: {debug.activeKeys.length ? debug.activeKeys.join(" ") : "—"}
            </div>
            <div>fps: {debug.fps}</div>
            {debug.lod && (
              <>
                <div
                  style={{
                    marginTop: 4,
                    borderTop: "1px solid #333",
                    paddingTop: 4,
                  }}
                >
                  lod gen:{debug.lod.gen} loaded:{debug.lod.loaded}
                </div>
                <div>
                  points: {(debug.lod.rendered / 1_000_000).toFixed(2)}M
                </div>
                {progress && (
                  <div>
                    nodes loading: {progress.loaded}/{progress.total}
                  </div>
                )}
                <div
                  style={{
                    marginTop: 4,
                    borderTop: "1px solid #333",
                    paddingTop: 4,
                    pointerEvents: "auto",
                    cursor: "pointer",
                    userSelect: "none",
                  }}
                  onClick={() => {
                    const next = !nodeDebugViz;
                    setNodeDebugViz(next);
                    viewerRef.current?.setNodeDebugViz(next);
                  }}
                >
                  node viz: {nodeDebugViz ? "on" : "off"}
                </div>
                {nodeDebugViz && (
                  <div style={{ lineHeight: 1.5 }}>
                    <span style={{ color: "#00ff00" }}>█</span> loaded{"  "}
                    <span style={{ color: "#ffff00" }}>█</span> pending{"  "}
                    <span style={{ color: "#ff4444" }}>█</span> missing
                    <div style={{ marginTop: 4, color: "#aaa", fontSize: 10 }}>
                      label:{" "}
                      <span style={{ color: "#fff" }}>
                        key px:&lt;screen px&gt; d:&lt;dist&gt;
                        ch:&lt;loaded&gt;/&lt;known&gt;
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {sidebarOpen && (
          <div style={s.sidebar}>
            <div>
              <div style={s.sectionLabel}>Rendering</div>
              <div style={s.sectionRows}>
                <div style={s.sectionRow}>
                  <span style={s.rowLabel}>Point size</span>
                  <button
                    onClick={() => changePointSize(-1)}
                    title="Decrease point size"
                    style={s.btn}
                  >
                    −
                  </button>
                  <span style={s.numericValue}>{pointSize.toFixed(3)}</span>
                  <button
                    onClick={() => changePointSize(1)}
                    title="Increase point size"
                    style={s.btn}
                  >
                    +
                  </button>
                </div>
                <div style={s.sectionRow}>
                  <span style={s.rowLabel}>Eye-Dome Lighting</span>
                  <button
                    onClick={() => {
                      const next = !edl;
                      setEdlState(next);
                      viewerRef.current?.setEdl(next);
                    }}
                    title={edl ? "Disable EDL" : "Enable EDL"}
                    style={{
                      ...s.btn,
                      width: "auto",
                      padding: "0 10px",
                      fontSize: 12,
                      background: edl
                        ? "rgba(100,180,255,0.3)"
                        : "rgba(255,255,255,0.1)",
                    }}
                  >
                    {edl ? "On" : "Off"}
                  </button>
                </div>
                <div style={s.sectionRow}>
                  <span style={s.rowLabel}>Color</span>
                  <select
                    value={colorMode}
                    onChange={(e) => {
                      const m = e.target.value as ColorMode;
                      setColorMode(m);
                      viewerRef.current?.setColorMode(m);
                    }}
                    style={{
                      background: "#1a1a1a",
                      border: "1px solid #3a3a3a",
                      borderRadius: 4,
                      color: "#ccc",
                      fontSize: 12,
                      padding: "3px 6px",
                      cursor: "pointer",
                    }}
                  >
                    {hasRgb && <option value="rgb">RGB</option>}
                    <option value="height">Z-coordinate</option>
                  </select>
                </div>
                {colorMode === "height" && (
                  <>
                    <div style={s.sectionRow}>
                      <span style={s.rowLabel}>Color ramp</span>
                      <select
                        value={colorRamp}
                        onChange={(e) => {
                          const r = e.target.value as RampName;
                          setColorRamp(r);
                          viewerRef.current?.setColorRamp(r);
                        }}
                        style={{
                          background: "#1a1a1a",
                          border: "1px solid #3a3a3a",
                          borderRadius: 4,
                          color: "#ccc",
                          fontSize: 12,
                          padding: "3px 6px",
                          cursor: "pointer",
                        }}
                      >
                        {RAMP_NAMES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                    {histogram && zRange && (
                      <ZHistogram
                        hist={histogram.bins}
                        zRange={zRange}
                        zMin={histogram.zMin}
                        zMax={histogram.zMax}
                        ramp={colorRamp}
                        onZRangeChange={(r) => {
                          setZRange(r);
                          viewerRef.current?.setZRange(r[0], r[1]);
                        }}
                      />
                    )}
                  </>
                )}
              </div>
            </div>

            <div>
              <div style={s.sectionLabel}>File</div>
              <div style={s.metaRows}>
                <div
                  style={{
                    ...s.metaFilename,
                    color: fileMeta ? "#ccc" : "#555",
                  }}
                >
                  {fileMeta?.name ?? "—"}
                </div>
                <div style={s.metaCount}>
                  {fileMeta ? fileMeta.count.toLocaleString() + " points" : "—"}
                </div>
                <div style={s.metaBounds}>
                  {(["X", "Y", "Z"] as const).map((axis, i) => (
                    <div key={axis}>
                      <span style={s.metaAxis}>{axis}</span>{" "}
                      {fileMeta
                        ? `${fileMeta.bounds[i].toFixed(2)} – ${fileMeta.bounds[i + 3].toFixed(2)}`
                        : "—"}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <button
          onClick={() => setSidebarOpen((o) => !o)}
          title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
          style={{ ...s.collapseBtn, left: sidebarOpen ? SIDEBAR_WIDTH : 0 }}
        >
          {sidebarOpen ? <ChevronLeft size={10} /> : <ChevronRight size={10} />}
        </button>
      </div>
    </div>
  );
}
