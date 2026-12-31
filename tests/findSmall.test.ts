import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/milo-findsmall" } }));
import { searchWith } from "../src/main/findSmall";
afterEach(() => vi.unstubAllEnvs());
const N = "It says wages rose by four percent.";
const said = (urls: string[], shown = urls) => ({ ok: true as const, data: [{ type: "web_search_tool_result", content: shown.map((url) => ({ url })) }, { type: "tool_use", name: "s", input: { sources: urls.map((url) => ({ title: "t", url, notes: N })) } }] as never[] });
const go = async (small: unknown, on = "1") => {
  vi.stubEnv("MILO_SAVE_SEARCH_SMALL", on);
  const asked: string[] = [];
  const ask = (async (b: { model?: string }) => (asked.push(b.model ?? ""), /haiku/.test(b.model ?? "") ? small : said(["https://big.org/a"]))) as never;
  const r = await searchWith({ model: "claude-sonnet-5-5" }, "s", 2, undefined, ask);
  const use = r.ok ? (r.data.find((b) => b.type === "tool_use")?.input as { sources: { url: string }[] }) : null;
  return { asked, urls: use?.sources.map((s) => s.url) };
};
it("off: only the big one looks", async () => expect((await go(said(["https://x.org"]), "0")).asked).toEqual(["claude-sonnet-5-5"]));
it("enough real ones: the small one's are used, and a made up address is dropped", async () => {
  const r = await go(said(["https://www.x.org/1/", "https://y.gov/2#a", "https://fake.edu/3"], ["https://x.org/1", "https://y.gov/2"]));
  expect(r.asked).toEqual(["claude-haiku-5-5"]);
  expect(r.urls).toEqual(["https://www.x.org/1/", "https://y.gov/2#a"]);
});
it("too few, no list, or it failed: the big one looks", async () => {
  for (const x of [said(["https://x.org/1", "https://fake.edu"], ["https://x.org/1"]), { ok: true, data: [{ type: "text", text: "none" }] }, { ok: false, text: "no" }]) {
    const r = await go(x);
    expect(r.asked).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(r.urls).toEqual(["https://big.org/a"]);
  }
});
it("another page of the same site is another address, tracking marks aren't, and one page twice is one source", async () => {
  expect((await go(said(["https://a.org/p.asp?id=999", "https://a.org/p.asp?id=372"], ["https://a.org/p.asp?id=372"]))).asked).toHaveLength(2);
  expect((await go(said(["https://a.org/1?utm_source=x", "https://a.org/1"], ["https://a.org/1"]))).asked).toHaveLength(2);
  expect((await go(said(["https://a.org/1?utm_source=x", "https://b.org/2"], ["https://a.org/1", "https://b.org/2"]))).asked).toHaveLength(1);
});
