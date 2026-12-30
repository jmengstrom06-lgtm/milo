// What a test may touch inside a phone (test/phone.ts), beside its core.
export * from "../src/core/index";
export * as fs from "../src/mac/fs";
export * as crypto from "../src/mac/crypto";
export * as store from "../src/core/store";
export * as milo from "../src/core/milo";
export * as remind from "../src/core/remind";
export * as tools from "../src/core/tools";
export * as library from "../../src/main/library";
export * as study from "../../src/main/studyStore";
export * as memory from "../../src/main/memory";
export * as ears from "../src/core/voice";
export { lines } from "../src/mac/blackbox";
export { chatFileStore, look } from "../src/core/sync";
export { jobs as jobBox } from "../src/core/mac";
