// The phone's engine, as the screens use it (api.ts). EXPO_PUBLIC_AEVOS=demo: made-up data, no network. The same at run time for the
// reviewer's email (review.ts): which one it is is settled in start(), before any screen has asked for anything.
import "../mac/globals"; // (first: what the rest takes for granted)
import { disk } from "../mac/disk";
import { native } from "../mac/native";
import type { Core } from "./api";
import { traced } from "./trace";
import { demo } from "./demo";
import { real } from "./real";
import { REVIEW, reviewing, setReview } from "./review";
export * from "./api";

const leave = async () => { setReview(false); await disk.settled(); await native.reload(); }, out = async () => { await leave(); return { ok: true as const }; };
const review: Core = { ...demo, demo: { use: () => true, leave }, account: { ...demo.account, signOut: out, remove: out }, start: async () => { demo.account.setName("Maya"); await demo.account.verify(REVIEW, "000000"); } };
const live = traced({ ...real, start: async () => {
  await disk.ready();
  if (reviewing()) return (now = review), review.start();
  return real.start();
} });
let now: Core = process.env.EXPO_PUBLIC_AEVOS === "demo" ? demo : live;
export const core: Core = new Proxy({} as Core, { get: (_, k) => now[k as keyof Core] });
