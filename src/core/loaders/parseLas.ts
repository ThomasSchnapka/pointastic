export interface LasHeader {
  versionMajor: number;
  versionMinor: number;
  pointFormat: number;
  pointCount: number;
  offsetToPoints: number;
  pointRecordLength: number;
  scale: [number, number, number];
  offset: [number, number, number];
  mins: [number, number, number];
  maxs: [number, number, number];
}

export function parseHeader(buffer: ArrayBuffer): LasHeader {
  const view = new DataView(buffer);

  const sig = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  if (sig !== "LASF") throw new Error("Not a LAS file");

  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const pointFormat = view.getUint8(104);
  const offsetToPoints = view.getUint32(96, true);
  const pointRecordLength = view.getUint16(105, true);

  // LAS 1.4 stores 64-bit counts at byte 247; earlier versions use 32-bit at byte 107
  let pointCount: number;
  if (versionMajor === 1 && versionMinor >= 4) {
    pointCount = Number(view.getBigUint64(247, true));
  } else {
    pointCount = view.getUint32(107, true);
  }

  const scale: [number, number, number] = [
    view.getFloat64(131, true),
    view.getFloat64(139, true),
    view.getFloat64(147, true),
  ];
  const offset: [number, number, number] = [
    view.getFloat64(155, true),
    view.getFloat64(163, true),
    view.getFloat64(171, true),
  ];
  const maxs: [number, number, number] = [
    view.getFloat64(179, true),
    view.getFloat64(195, true),
    view.getFloat64(211, true),
  ];
  const mins: [number, number, number] = [
    view.getFloat64(187, true),
    view.getFloat64(203, true),
    view.getFloat64(219, true),
  ];

  return {
    versionMajor,
    versionMinor,
    pointFormat,
    pointCount,
    offsetToPoints,
    pointRecordLength,
    scale,
    offset,
    mins,
    maxs,
  };
}

// Byte offset of RGB within a point record, by format. -1 = no RGB.
const RGB_OFFSET: Record<number, number> = {
  2: 20,
  3: 28,
  5: 28,
  7: 30,
  8: 30,
  10: 30,
};

// Returns Float32Array of [r, g, b, r, g, b, ...] in 0..1, or null if format has no RGB.
export function parseColors(
  buffer: ArrayBuffer,
  header: LasHeader,
  maxPoints = header.pointCount,
): Float32Array | null {
  const rgbOffset = RGB_OFFSET[header.pointFormat];
  if (rgbOffset === undefined) return null;
  const count = Math.min(maxPoints, header.pointCount);
  const view = new DataView(buffer);
  const colors = new Float32Array(count * 3);
  const stride = header.pointRecordLength;
  for (let i = 0; i < count; i++) {
    const base = i * stride + rgbOffset;
    colors[i * 3 + 0] = view.getUint16(base + 0, true) / 65535;
    colors[i * 3 + 1] = view.getUint16(base + 2, true) / 65535;
    colors[i * 3 + 2] = view.getUint16(base + 4, true) / 65535;
  }
  return colors;
}

// Returns Float32Array of [x, y, z, x, y, z, ...] relative to `origin`.
// buffer must be the point data slice starting at offsetToPoints.
// Subtract origin before assigning to float32 so large absolute coords don't lose precision.
export function parsePoints(
  buffer: ArrayBuffer,
  header: LasHeader,
  maxPoints = header.pointCount,
  origin: [number, number, number] = [0, 0, 0],
): Float32Array {
  const count = Math.min(maxPoints, header.pointCount);
  const view = new DataView(buffer);
  const positions = new Float32Array(count * 3);
  const [sx, sy, sz] = header.scale;
  const [ox, oy, oz] = header.offset;
  const stride = header.pointRecordLength;

  for (let i = 0; i < count; i++) {
    const base = i * stride;
    positions[i * 3 + 0] = view.getInt32(base + 0, true) * sx + ox - origin[0];
    positions[i * 3 + 1] = view.getInt32(base + 4, true) * sy + oy - origin[1];
    positions[i * 3 + 2] = view.getInt32(base + 8, true) * sz + oz - origin[2];
  }

  return positions;
}
