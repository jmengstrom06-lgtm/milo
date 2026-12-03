// Smoke mode: the nightly Mac smoke test (tests-e2e/macSmoke.ts) launches the real, built Milo.app with
// MILO_SMOKE=1. Nothing here runs unless that variable is set, so it is inert for students.
// What it changes, and only in smoke mode:
// - its own data folder (MILO_SMOKE_DATA), so a run never touches a real student's data, sign-in or setup;
// - no telemetry, no self-updates, and Milo's server points at the test's local stand-in (never the real one);
// - never asks macOS for a permission (mic, screen, accessibility, automation), since nobody is there to click;
//   the mic is Chromium's fake device instead (no real audio).
// main.ts imports this FIRST, so it is set up before any other module reads the environment.

import { app } from "electron";

export const smokeOn = () => process.env.MILO_SMOKE === "1";

if (smokeOn()) {
  process.env.MILO_NO_TELEMETRY = "1";
  process.env.MILO_NO_UPDATES = "1";
  // The test passes its local stand-in server. Without one, use an address that goes nowhere.
  if (!process.env.MILO_SUPABASE_URL) process.env.MILO_SUPABASE_URL = "http://127.0.0.1:9";
  // No real keys, ever: every AI and voice call must go to the stand-in.
  for (const k of ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "DEEPGRAM_API_KEY", "OPENAI_API_KEY"]) delete process.env[k];
  if (process.env.MILO_SMOKE_DATA) app.setPath("userData", process.env.MILO_SMOKE_DATA);
  // A stand-in microphone (Chromium's fake device: no real mic is opened, macOS is never asked), so the test can
  // turn listening on and check that quitting while listening still works.
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
}

/** Smoke mode's mic is Chromium's fake device: "allowed" without asking macOS. */
export const smokeFakeMic = () => smokeOn();
