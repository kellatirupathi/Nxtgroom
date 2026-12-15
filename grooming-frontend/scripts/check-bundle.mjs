import { readdir, stat } from "node:fs/promises";
import path from "node:path";

const assetsDir = path.resolve("dist", "assets");
const entries = await readdir(assetsDir);
// The body-detection worker is its own download, fetched only by the camera
// screens and never part of a page load, so it has its own limit and does not
// count toward the page budget. It carries TensorFlow's core, model reader
// and WebAssembly engine, which cannot be shared with the page's chunks.
const isWorker = (name) => name.startsWith("poseWorker-");
const MAX_WORKER_BYTES = 1100 * 1024;
for (const name of entries.filter((entry) => entry.endsWith(".js") && isWorker(entry))) {
  const { size } = await stat(path.join(assetsDir, name));
  if (size > MAX_WORKER_BYTES) throw new Error(`Worker budget exceeded: ${name}=${size} bytes`);
  console.log(`Worker budget passed: ${name}=${size} bytes.`);
}
const javascript = entries.filter((name) => name.endsWith(".js") && !isWorker(name));
const sizes = await Promise.all(javascript.map(async (name) => ({
  name,
  bytes: (await stat(path.join(assetsDir, name))).size,
})));
const largest = sizes.reduce((current, item) => item.bytes > current.bytes ? item : current, { name: "", bytes: 0 });
const total = sizes.reduce((sum, item) => sum + item.bytes, 0);
const MAX_CHUNK_BYTES = 750 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

if (largest.bytes > MAX_CHUNK_BYTES || total > MAX_TOTAL_BYTES) {
  throw new Error(
    `Bundle budget exceeded: largest ${largest.name}=${largest.bytes} bytes, total=${total} bytes`
  );
}
console.log(`Bundle budget passed: largest=${largest.bytes} bytes, total=${total} bytes across ${sizes.length} chunks.`);
