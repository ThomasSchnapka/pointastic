export interface PlyResult {
  positions: Float32Array;
  colors: Float32Array | null;
  pointCount: number;
  mins: [number, number, number];
  maxs: [number, number, number];
}

interface PlyProperty {
  name: string;
  type: string;
}

interface PlyHeader {
  format: "ascii" | "binary_little_endian" | "binary_big_endian";
  vertexCount: number;
  properties: PlyProperty[];
  headerByteLength: number;
}

const TYPE_SIZES: Record<string, number> = {
  char: 1,
  uchar: 1,
  short: 2,
  ushort: 2,
  int: 4,
  uint: 4,
  float: 4,
  double: 8,
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  float32: 4,
  float64: 8,
};

function parseHeader(buffer: ArrayBuffer): PlyHeader {
  const bytes = new Uint8Array(buffer);
  let pos = 0;
  let headerText = "";

  // Read until "end_header\n"
  const END = "end_header";
  while (pos < bytes.length) {
    const ch = String.fromCharCode(bytes[pos++]);
    headerText += ch;
    if (headerText.endsWith(END)) {
      // consume the trailing newline
      if (bytes[pos] === 13) pos++; // \r
      if (bytes[pos] === 10) pos++; // \n
      break;
    }
  }

  const lines = headerText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines[0] !== "ply") throw new Error("Not a PLY file");

  let format: PlyHeader["format"] = "ascii";
  let vertexCount = 0;
  const properties: PlyProperty[] = [];
  let inVertexElement = false;

  for (const line of lines) {
    if (line.startsWith("format ")) {
      const parts = line.split(" ");
      const fmt = parts[1];
      if (fmt === "ascii") format = "ascii";
      else if (fmt === "binary_little_endian") format = "binary_little_endian";
      else if (fmt === "binary_big_endian") format = "binary_big_endian";
      else throw new Error(`Unsupported PLY format: ${fmt}`);
    } else if (line.startsWith("element ")) {
      const parts = line.split(" ");
      inVertexElement = parts[1] === "vertex";
      if (inVertexElement) vertexCount = parseInt(parts[2], 10);
    } else if (line.startsWith("property ") && inVertexElement) {
      const parts = line.split(" ");
      if (parts[1] === "list") continue; // skip list properties (faces etc.)
      properties.push({ type: parts[1], name: parts[2] });
    }
  }

  if (vertexCount === 0) throw new Error("PLY file has no vertices");

  return { format, vertexCount, properties, headerByteLength: pos };
}

function propIndex(props: PlyProperty[], ...names: string[]): number {
  for (const name of names) {
    const i = props.findIndex((p) => p.name === name);
    if (i !== -1) return i;
  }
  return -1;
}

function readValue(
  view: DataView,
  offset: number,
  type: string,
  littleEndian: boolean,
): number {
  switch (type) {
    case "float":
    case "float32":
      return view.getFloat32(offset, littleEndian);
    case "double":
    case "float64":
      return view.getFloat64(offset, littleEndian);
    case "int":
    case "int32":
      return view.getInt32(offset, littleEndian);
    case "uint":
    case "uint32":
      return view.getUint32(offset, littleEndian);
    case "short":
    case "int16":
      return view.getInt16(offset, littleEndian);
    case "ushort":
    case "uint16":
      return view.getUint16(offset, littleEndian);
    case "char":
    case "int8":
      return view.getInt8(offset);
    case "uchar":
    case "uint8":
      return view.getUint8(offset);
    default:
      throw new Error(`Unknown PLY type: ${type}`);
  }
}

export function parsePly(buffer: ArrayBuffer, maxPoints = Infinity): PlyResult {
  const header = parseHeader(buffer);
  const { format, vertexCount, properties, headerByteLength } = header;

  const xIdx = propIndex(properties, "x");
  const yIdx = propIndex(properties, "y");
  const zIdx = propIndex(properties, "z");
  if (xIdx === -1 || yIdx === -1 || zIdx === -1)
    throw new Error("PLY file missing x/y/z properties");

  const rIdx = propIndex(properties, "red", "r", "diffuse_red");
  const gIdx = propIndex(properties, "green", "g", "diffuse_green");
  const bIdx = propIndex(properties, "blue", "b", "diffuse_blue");
  const hasColor = rIdx !== -1 && gIdx !== -1 && bIdx !== -1;

  const count = Math.min(maxPoints, vertexCount);

  if (format === "ascii") {
    return parseAscii(
      buffer,
      headerByteLength,
      properties,
      count,
      xIdx,
      yIdx,
      zIdx,
      rIdx,
      gIdx,
      bIdx,
      hasColor,
    );
  } else {
    const littleEndian = format === "binary_little_endian";
    return parseBinary(
      buffer,
      headerByteLength,
      properties,
      count,
      xIdx,
      yIdx,
      zIdx,
      rIdx,
      gIdx,
      bIdx,
      hasColor,
      littleEndian,
    );
  }
}

function parseAscii(
  buffer: ArrayBuffer,
  headerByteLength: number,
  properties: PlyProperty[],
  count: number,
  xIdx: number,
  yIdx: number,
  zIdx: number,
  rIdx: number,
  gIdx: number,
  bIdx: number,
  hasColor: boolean,
): PlyResult {
  const text = new TextDecoder().decode(buffer.slice(headerByteLength));
  const lines = text.split("\n");

  const positions = new Float32Array(count * 3);
  const colors = hasColor ? new Float32Array(count * 3) : null;

  // First pass: collect raw positions to compute origin (centroid)
  const rawX = new Float64Array(count);
  const rawY = new Float64Array(count);
  const rawZ = new Float64Array(count);
  const mins: [number, number, number] = [Infinity, Infinity, Infinity];
  const maxs: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i < count; i++) {
    const parts = lines[i].trim().split(/\s+/);
    rawX[i] = parseFloat(parts[xIdx]);
    rawY[i] = parseFloat(parts[yIdx]);
    rawZ[i] = parseFloat(parts[zIdx]);
    if (rawX[i] < mins[0]) mins[0] = rawX[i];
    if (rawY[i] < mins[1]) mins[1] = rawY[i];
    if (rawZ[i] < mins[2]) mins[2] = rawZ[i];
    if (rawX[i] > maxs[0]) maxs[0] = rawX[i];
    if (rawY[i] > maxs[1]) maxs[1] = rawY[i];
    if (rawZ[i] > maxs[2]) maxs[2] = rawZ[i];
  }

  const origin: [number, number, number] = [
    (mins[0] + maxs[0]) / 2,
    (mins[1] + maxs[1]) / 2,
    (mins[2] + maxs[2]) / 2,
  ];

  const rType = hasColor ? properties[rIdx].type : "";
  const rIsFloat =
    rType === "float" ||
    rType === "float32" ||
    rType === "double" ||
    rType === "float64";

  for (let i = 0; i < count; i++) {
    positions[i * 3 + 0] = rawX[i] - origin[0];
    positions[i * 3 + 1] = rawY[i] - origin[1];
    positions[i * 3 + 2] = rawZ[i] - origin[2];

    if (hasColor && colors) {
      const parts = lines[i].trim().split(/\s+/);
      const rv = parseFloat(parts[rIdx]);
      const gv = parseFloat(parts[gIdx]);
      const bv = parseFloat(parts[bIdx]);
      colors[i * 3 + 0] = rIsFloat ? rv : rv / 255;
      colors[i * 3 + 1] = rIsFloat ? gv : gv / 255;
      colors[i * 3 + 2] = rIsFloat ? bv : bv / 255;
    }
  }

  return { positions, colors, pointCount: count, mins, maxs };
}

function parseBinary(
  buffer: ArrayBuffer,
  headerByteLength: number,
  properties: PlyProperty[],
  count: number,
  xIdx: number,
  yIdx: number,
  zIdx: number,
  rIdx: number,
  gIdx: number,
  bIdx: number,
  hasColor: boolean,
  littleEndian: boolean,
): PlyResult {
  const stride = properties.reduce(
    (acc, p) => acc + (TYPE_SIZES[p.type] ?? 4),
    0,
  );
  const view = new DataView(buffer, headerByteLength);

  const offsets = properties.map((_, i) => {
    let off = 0;
    for (let j = 0; j < i; j++) off += TYPE_SIZES[properties[j].type] ?? 4;
    return off;
  });

  // First pass for bounds
  const mins: [number, number, number] = [Infinity, Infinity, Infinity];
  const maxs: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i < count; i++) {
    const base = i * stride;
    const x = readValue(
      view,
      base + offsets[xIdx],
      properties[xIdx].type,
      littleEndian,
    );
    const y = readValue(
      view,
      base + offsets[yIdx],
      properties[yIdx].type,
      littleEndian,
    );
    const z = readValue(
      view,
      base + offsets[zIdx],
      properties[zIdx].type,
      littleEndian,
    );
    if (x < mins[0]) mins[0] = x;
    if (y < mins[1]) mins[1] = y;
    if (z < mins[2]) mins[2] = z;
    if (x > maxs[0]) maxs[0] = x;
    if (y > maxs[1]) maxs[1] = y;
    if (z > maxs[2]) maxs[2] = z;
  }

  const origin: [number, number, number] = [
    (mins[0] + maxs[0]) / 2,
    (mins[1] + maxs[1]) / 2,
    (mins[2] + maxs[2]) / 2,
  ];

  const positions = new Float32Array(count * 3);
  const colors = hasColor ? new Float32Array(count * 3) : null;

  const rType = hasColor ? properties[rIdx].type : "";
  const rIsFloat =
    rType === "float" ||
    rType === "float32" ||
    rType === "double" ||
    rType === "float64";

  for (let i = 0; i < count; i++) {
    const base = i * stride;
    positions[i * 3 + 0] =
      readValue(
        view,
        base + offsets[xIdx],
        properties[xIdx].type,
        littleEndian,
      ) - origin[0];
    positions[i * 3 + 1] =
      readValue(
        view,
        base + offsets[yIdx],
        properties[yIdx].type,
        littleEndian,
      ) - origin[1];
    positions[i * 3 + 2] =
      readValue(
        view,
        base + offsets[zIdx],
        properties[zIdx].type,
        littleEndian,
      ) - origin[2];

    if (hasColor && colors) {
      const rv = readValue(
        view,
        base + offsets[rIdx],
        properties[rIdx].type,
        littleEndian,
      );
      const gv = readValue(
        view,
        base + offsets[gIdx],
        properties[gIdx].type,
        littleEndian,
      );
      const bv = readValue(
        view,
        base + offsets[bIdx],
        properties[bIdx].type,
        littleEndian,
      );
      colors[i * 3 + 0] = rIsFloat ? rv : rv / 255;
      colors[i * 3 + 1] = rIsFloat ? gv : gv / 255;
      colors[i * 3 + 2] = rIsFloat ? bv : bv / 255;
    }
  }

  return { positions, colors, pointCount: count, mins, maxs };
}
