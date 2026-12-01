import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Every unit test and every eval (the eval scripts run vite-node with this config) is a test run: Milo's
// Supabase target must then be the test copy, never live (src/main/supabaseTarget.ts throws otherwise).
process.env.MILO_EVAL ||= "1";

// Unit tests run in plain Node (no Electron, no browser): pure logic only. Electron is stubbed out.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { electron: fileURLToPath(new URL("./tests/stubs/electron.ts", import.meta.url)) } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
