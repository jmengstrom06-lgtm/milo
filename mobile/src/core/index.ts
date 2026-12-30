// The phone's engine, as the screens use it (api.ts). EXPO_PUBLIC_AEVOS=demo: made-up data, no network.
import type { Core } from "./api";
import { demo } from "./demo";
export * from "./api";
export const core: Core = demo;
