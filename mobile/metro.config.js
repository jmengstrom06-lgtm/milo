// The phone runs Milo's own code from ../src (what he says, how a chat is joined, how a paper is built), not a copy of it.
// What that code asks of a Mac (files, Electron, the account's sign-in) is answered by src/mac/* here.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");
const config = getDefaultConfig(__dirname);
const here = (f) => path.join(__dirname, "src/mac", f), main = path.join(__dirname, "../src/main") + path.sep;
config.watchFolders = [path.join(__dirname, "../src")];
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
/** Node and Electron, as the phone has them. */
const BUILTIN = { electron: "electron.ts", fs: "fs.ts", path: "path.ts", crypto: "crypto.ts", os: "os.ts" };
/** Files of the Mac app that are another thing on a phone. */
const INSTEAD = { account: "account.ts", blackbox: "blackbox.ts", google: "google.ts" };
config.resolver.resolveRequest = (ctx, name, platform) => {
  const b = BUILTIN[name.replace(/^node:/, "")];
  if (b && (ctx.originModulePath.startsWith(main) || name.startsWith("node:") || name === "electron")) return { type: "sourceFile", filePath: here(b) };
  if (ctx.originModulePath.startsWith(main) && name.startsWith("./") && INSTEAD[name.slice(2)]) return { type: "sourceFile", filePath: here(INSTEAD[name.slice(2)]) };
  return ctx.resolveRequest(ctx, name, platform);
};
module.exports = config;
