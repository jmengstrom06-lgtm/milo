// `npm run eval:measure`: the repo's usual test config, with an Electron stand-in that has a data folder of its own (notes, voice
// and cards are really written, in a temp folder) and keeps the app's doors, so the real rewrite can be asked through its own one.
import { fileURLToPath } from "node:url";
import base from "../../vitest.config";

// (pdf-lib by its plain Node build, the one the tests load: its other one isn't in every install)
export default { ...base, resolve: { alias: { electron: fileURLToPath(new URL("./electron.ts", import.meta.url)), "pdf-lib": "pdf-lib/cjs/index.js" } } };
