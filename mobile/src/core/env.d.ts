declare module "react-dom/server.browser" {
  export function renderToStaticMarkup(el: import("react").ReactNode): string;
}
// The Mac's files are written for Node's timers, which can be let go of. Here a timer is a number.
interface Number { unref(): void }
declare module "buffer/" { export { Buffer } from "node:buffer"; }
declare module "pako" {
  export class Inflate { constructor(o?: { raw?: boolean; chunkSize?: number }); push(d: Uint8Array, mode: number | boolean): boolean; onData: (c: Uint8Array | string) => void; onEnd: (status: number) => void; err: number; msg: string; result: Uint8Array | string }
  export function deflateRaw(d: Uint8Array): Uint8Array;
}
