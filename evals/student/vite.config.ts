// `npm run eval:student` runs with this config: the repo's usual one (Electron stubbed out) plus one swap:
// Milo's Chrome-extension bridge (src/main/bridge.ts) becomes evals/student/fakeBridge.ts, so his real D2L
// reader and web helper drive the fake student's browser. Nothing in src/ changes.
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import base from "../../vitest.config";

const FAKE_BRIDGE = fileURLToPath(new URL("./fakeBridge.ts", import.meta.url));

export const swapBridge = (): Plugin => ({
  name: "milo-fake-bridge",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer && /[\\/]src[\\/]main[\\/][^\\/]+\.ts$/.test(importer) && /^\.\/bridge(\.ts)?$/.test(source)) return FAKE_BRIDGE;
    return null;
  },
});

export default mergeConfig(base, { plugins: [swapBridge()] });
