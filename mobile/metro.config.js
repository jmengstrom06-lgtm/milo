// The phone runs Milo's own code from ../src (what he says, how a chat is joined, how a paper is built), not a copy of it.
// What that code asks of a Mac (files, Electron, the disk) is answered by src/mac/* here: phoneFiles.js has the list.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("node:path");
const { app, instead, ours } = require("./phoneFiles");
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.join(__dirname, "../src")];
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.disableHierarchicalLookup = false;
config.resolver.resolveRequest = (ctx, name, platform) => {
  const filePath = instead(name, ctx.originModulePath);
  return filePath ? { type: "sourceFile", filePath } : ctx.resolveRequest(ours(name, ctx.originModulePath) ? { ...ctx, originModulePath: app } : ctx, name, platform);
};
module.exports = config;
