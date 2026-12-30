// Node's os. The name of this phone is made up once and kept in its Keychain, which no backup copies: two phones are never one
// device (studyStore.ts keeps one log for each).
import { randomUUID } from "./crypto";
import { secrets } from "./secrets";
export const homedir = () => "/data", tmpdir = () => "/data/tmp", platform = () => "ios", release = () => "", arch = () => "arm64";
let name = "";
export function hostname(): string {
  if (name) return name;
  name = secrets.get("device") ?? "";
  if (!name) secrets.set("device", (name = `iphone-${randomUUID()}`));
  return name;
}
const os = { homedir, tmpdir, hostname, platform, release, arch };
export default os;
