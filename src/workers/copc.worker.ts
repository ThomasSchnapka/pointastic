import { initCopc, fetchNode } from "../core/loaders/parseCopc";
import type { CopcState } from "../core/loaders/parseCopc";

const CONCURRENCY = 4;

// `self` resolves to the DOM `Window.postMessage` overload under this
// project's lib config; this file only ever runs in a worker context.
const postMessage = self.postMessage as (
  message: unknown,
  transfer?: Transferable[],
) => void;

let state: CopcState | null = null;
let hasRgb = false;
let queue: { key: string; gen: number }[] = [];
let activeWorkers = 0;

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;

  if (msg.type === "init") {
    try {
      const { state: s, meta, nodeIndex } = await initCopc(msg.source);
      state = s;
      hasRgb = meta.hasRgb;
      postMessage({ type: "ready", meta, nodeIndex });
    } catch (err) {
      postMessage({ type: "error", error: (err as Error).message });
    }
    return;
  }

  if (msg.type === "fetch") {
    const gen: number = msg.gen;
    for (const key of msg.keys as string[]) queue.push({ key, gen });
    topUpWorkers();
    return;
  }

  if (msg.type === "cancel") {
    queue = [];
    return;
  }
};

function topUpWorkers() {
  if (!state) return;
  while (activeWorkers < CONCURRENCY && queue.length > 0) {
    activeWorkers++;
    runWorker();
  }
}

async function runWorker() {
  while (queue.length > 0) {
    const { key, gen } = queue.shift()!;
    try {
      const chunk = await fetchNode(state!, key, hasRgb, state!.origin);
      const transferables: Transferable[] = [chunk.positions.buffer];
      if (chunk.colors) transferables.push(chunk.colors.buffer);
      postMessage({ type: "chunk", key, gen, chunk }, transferables);
    } catch (err) {
      postMessage({
        type: "chunk-error",
        key,
        gen,
        error: (err as Error).message,
      });
    }
  }
  activeWorkers--;
}
