// Builds whisper.cpp's command-line tool (MIT) -> dist/milo-whisper, for on-device lecture transcription.
// Source: a pinned release commit, checked after cloning. CPU build with Apple's Accelerate (no Metal), static,
// so one file works on every supported Mac. Universal (Apple chip + Intel) when MILO_UNIVERSAL=1.
// Skips quietly when not on a Mac, or without git/cmake: Milo still works, lectures just use the cloud.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TAG = "v1.9.6";
const COMMIT = "96ec4d9823e9d0211944172da35f9f29134af990";
const root = path.join(__dirname, "..");
const out = path.join(root, "dist", "milo-whisper");
const stamp = `${out}.stamp`;
const want = `${COMMIT} ${process.env.MILO_UNIVERSAL === "1" ? "universal" : process.arch}`;
// Release builds (npm run dist / release, CI's build-mac) and the on-device check set this: no whisper = no release.
// Dev builds stay lenient: Milo still works, lectures just use the cloud.
const required = process.env.MILO_REQUIRE_WHISPER === "1";

let work = null;
function skip(why) {
  if (work) fs.rmSync(work, { recursive: true, force: true });
  if (required) console.error(`[whisper] FAILED (MILO_REQUIRE_WHISPER=1): ${why}`);
  else console.log(`[whisper] ${why}`);
  process.exit(required ? 1 : 0);
}
if (process.platform !== "darwin") skip("not on a Mac, skipping");
if (fs.existsSync(out) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === want) {
  console.log("[whisper] up to date");
  process.exit(0);
}
for (const tool of ["git", "cmake"]) {
  try {
    execFileSync(tool, ["--version"], { stdio: "ignore" });
  } catch {
    skip(`${tool} not found: lectures will be transcribed in the cloud`);
  }
}
work = fs.mkdtempSync(path.join(os.tmpdir(), "milo-whisper-"));
try {
  const src = path.join(work, "whisper.cpp");
  execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", TAG, "https://github.com/ggml-org/whisper.cpp", src], { stdio: "inherit" });
  const head = execFileSync("git", ["-C", src, "rev-parse", "HEAD"]).toString().trim();
  if (head !== COMMIT) throw new Error(`whisper.cpp ${TAG} is ${head}, expected ${COMMIT}`);
  const build = path.join(src, "build");
  const archs = process.env.MILO_UNIVERSAL === "1" ? "arm64;x86_64" : process.arch === "arm64" ? "arm64" : "x86_64";
  execFileSync(
    "cmake",
    ["-S", src, "-B", build, "-DCMAKE_BUILD_TYPE=Release", `-DCMAKE_OSX_ARCHITECTURES=${archs}`, "-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0",
      "-DBUILD_SHARED_LIBS=OFF", "-DGGML_METAL=OFF", "-DGGML_NATIVE=OFF", "-DGGML_ACCELERATE=ON", "-DGGML_BLAS=OFF",
      "-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_BUILD_SERVER=OFF", "-DWHISPER_SDL2=OFF"],
    { stdio: "inherit" }
  );
  execFileSync("cmake", ["--build", build, "--config", "Release", "-j", String(os.cpus().length), "--target", "whisper-cli"], { stdio: "inherit" });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(path.join(build, "bin", "whisper-cli"), out);
  fs.chmodSync(out, 0o755);
  fs.writeFileSync(stamp, want);
  console.log(`[whisper] built dist/milo-whisper (${archs})`);
} catch (e) {
  skip(`build failed (${e.message}): lectures will be transcribed in the cloud`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
