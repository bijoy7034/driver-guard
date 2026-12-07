import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const packageWasmDirectory = join(
  scriptDirectory,
  "..",
  "node_modules",
  "@mediapipe",
  "tasks-vision",
  "wasm",
);
const publicWasmDirectory = join(
  scriptDirectory,
  "..",
  "public",
  "mediapipe",
  "wasm",
);

await mkdir(publicWasmDirectory, { recursive: true });
for (const asset of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  await copyFile(join(packageWasmDirectory, asset), join(publicWasmDirectory, asset));
}
