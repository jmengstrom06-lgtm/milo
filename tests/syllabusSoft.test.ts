// One unreadable page in D2L must not fail the whole syllabus read (re-review, Dec 4).
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/d2l", () => ({
  d2lOrigin: () => "https://tcu.brightspace.com",
  contentTopics: async () => [
    { Title: "Syllabus", Url: "/content/syllabus.html", TypeIdentifier: "File", path: "Start Here" },
    { Title: "Syllabus (AI policy)", Url: "/content/syllabus2.html", TypeIdentifier: "File", path: "Start Here" },
  ],
  // the first file comes back as something that can't even be decoded
  fileBase64: async (_p: string, url: string) => (/syllabus\.html/.test(url) ? (12345 as unknown as string) : Buffer.from("<p>Course syllabus. Use of AI tools such as ChatGPT is allowed for brainstorming only &#99999999; see policy.</p>").toString("base64")),
}));

describe("syllabusSource fails soft", () => {
  it("a file that throws while being read is skipped; the next candidate is used", async () => {
    const { syllabusSource, readTopic } = await import("../src/main/syllabus");
    await expect(readTopic("p", { Title: "Syllabus", Url: "/content/syllabus.html" })).rejects.toThrow();
    const got = await syllabusSource("https://tcu.brightspace.com/d2l/home", { id: 1, name: "Stats", short: "Stats", code: "INSC", subject: "INSC" }, { wantAi: true });
    expect(got?.title).toBe("Syllabus (AI policy)");
    expect(got?.text).toContain("allowed for brainstorming only  see policy.");
  });
});
