// The unit-test config with the network blocked (tests/stubs/noNetwork.ts as a setup file). Used only by
// tests/noNetworkInUnit.test.ts, which runs the fake-student harness tests under it.
import { fileURLToPath } from "node:url";
import { mergeConfig } from "vitest/config";
import base from "../../vitest.config";

export default mergeConfig(base, {
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: { setupFiles: [fileURLToPath(new URL("./noNetwork.ts", import.meta.url))] },
});
