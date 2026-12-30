// The phone's engine, as the screens use it (api.ts). EXPO_PUBLIC_AEVOS=demo: made-up data, no network.
import "../mac/globals"; // (first: what the rest takes for granted)
import type { Core } from "./api";
import { traced } from "./trace";
import { demo } from "./demo";
import { real } from "./real";
export * from "./api";
export const core: Core = process.env.EXPO_PUBLIC_AEVOS === "demo" ? demo : traced(real);
