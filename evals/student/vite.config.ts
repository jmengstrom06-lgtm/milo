// `npm run eval:student` runs with this config: the repo's usual one (Electron stubbed out) plus two swaps,
// so nothing in src/ changes:
// - Milo's Chrome-extension bridge (src/main/bridge.ts) becomes fakeBridge.ts: his real web helper drives the
//   fake student's Playwright browser.
// - Electron's stub gets a hidden D2L page (fakeElectron.ts): his real D2L reader signs in and reads the fake
//   D2L the way he does when Chrome can't (the path tests/fakeD2L.test.ts covers).
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import base from "../../vitest.config";

const FAKE_BRIDGE = fileURLToPath(new URL("./fakeBridge.ts", import.meta.url));
const FAKE_ELECTRON = fileURLToPath(new URL("./fakeElectron.ts", import.meta.url));

export const swapBridge = (): Plugin => ({
  name: "milo-fake-bridge",
  enforce: "pre",
  resolveId(source, importer) {
    if (importer && /[\\/]src[\\/]main[\\/][^\\/]+\.ts$/.test(importer) && /^\.\/bridge(\.ts)?$/.test(source)) return FAKE_BRIDGE;
    // "electron" (already pointed at the test stub by the base config's alias), except for fakeElectron itself
    if ((source === "electron" || /[\\/]tests[\\/]stubs[\\/]electron(\.ts)?$/.test(source)) && importer !== FAKE_ELECTRON) return FAKE_ELECTRON;
    return null;
  },
});

export default mergeConfig(base, { plugins: [swapBridge()] });
