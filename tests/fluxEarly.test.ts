// The connection that is got ready at a probable "Milo" (ears.openEarly) can be closed before it has finished
// opening. Two things must then hold: it never opens afterwards and sits there with no owner, and a confirmed
// wake right after it still gets its live words. $0: a fake socket, a fake backend.
import { beforeEach, describe, expect, it, vi } from "vitest";

const socks: { url: string; handlers: Record<string, (...a: unknown[]) => void>; sent: unknown[]; terminated: boolean; closed: boolean; readyState: number; open(): void }[] = [];
vi.mock("ws", () => {
  class FakeWS {
    static OPEN = 1;
    readyState = 0;
    handlers: Record<string, (...a: unknown[]) => void> = {};
    sent: unknown[] = [];
    terminated = false;
    closed = false;
    constructor(public url: string) {
      socks.push(this as never);
    }
    on(ev: string, fn: (...a: unknown[]) => void) {
      this.handlers[ev] = fn;
    }
    send(b: unknown) {
      this.sent.push(b);
    }
    terminate() {
      this.terminated = true;
      this.handlers.close?.(1006, Buffer.from(""));
    }
    close() {
      this.closed = true;
    }
    open() {
      this.readyState = 1;
      this.handlers.open?.();
    }
  }
  return { default: FakeWS };
});
let release: (() => void) | null = null;
let asked = 0;
vi.mock("../src/main/account", () => ({
  account: () => ({ signedIn: true }),
  backend: async () => {
    asked++;
    await new Promise<void>((r) => (release = r)); // the pass is on its way
    return { ok: true, json: async () => ({ access_token: `t${asked}`, expires_in: 600 }) };
  },
}));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));

const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
beforeEach(() => {
  socks.length = 0;
  asked = 0;
  release = null;
  vi.resetModules();
});

describe("a connection got ready early, then dropped", () => {
  it("closed while its pass is still being fetched: it never opens afterwards", async () => {
    const flux = await import("../src/main/flux");
    const p = flux.openFlux();
    await tick();
    flux.closeFlux(); // whisper said no
    release!();
    expect(await p).toBe(false);
    await tick();
    expect(socks).toEqual([]); // no socket was ever made
  });
  it("closed while the socket is still connecting: it is torn down", async () => {
    const flux = await import("../src/main/flux");
    const p = flux.openFlux();
    await tick();
    release!();
    await tick();
    expect(socks).toHaveLength(1);
    flux.closeFlux();
    expect(socks[0].terminated).toBe(true);
    await p;
  });
  it("...and a confirmed wake right after it still gets its live words (a fresh open, not the dropped one's 'no')", async () => {
    const flux = await import("../src/main/flux");
    const dropped = flux.openFlux(); // got ready at a probable name
    await tick();
    flux.closeFlux(); // not confirmed
    const real = flux.openFlux(); // a real "Hey Milo" straight after, while the first pass is still on its way
    release!(); // the dropped one's pass arrives: it gives up
    expect(await dropped).toBe(false);
    await tick();
    release?.(); // the fresh open's pass (if it had to ask again)
    await tick();
    expect(socks).toHaveLength(1);
    socks[0].open();
    expect(await real).toBe(true);
  });
});
