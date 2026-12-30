// The phone runs Milo's own code from ../src (what he says, how a chat is joined, how a paper is built), not a copy of it.
// What that code asks of a Mac (files, Electron, the disk) is answered by src/mac/* here: phoneFiles.js has the list.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");
const { app, instead, ours } = require("./phoneFiles");
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.join(__dirname, "../src")];
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
// (tslib's door for "import" hands on a default its own file doesn't have: pdf-lib would fall over at the first line)
const tslib = path.join(path.dirname(require.resolve("tslib", { paths: [__dirname] })), "tslib.es6.js");
config.resolver.resolveRequest = (ctx, name, platform) => {
  if (name === "tslib") return { type: "sourceFile", filePath: tslib };
  const filePath = instead(name, ctx.originModulePath);
  return filePath ? { type: "sourceFile", filePath } : ctx.resolveRequest(ours(name, ctx.originModulePath) ? { ...ctx, originModulePath: app } : ctx, name, platform);
};
module.exports = config;
