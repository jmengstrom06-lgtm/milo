// A React hook after an early "return" crashes the whole window the moment the page has something to show (Dec 29 2026: a
// spreadsheet card that loaded a moment late). No screen may have one.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));
function late(name: string, text: string): string[] {
  const s = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), out: string[] = [];
  const hook = (k: ts.Node): boolean => !ts.isFunctionLike(k) && ((ts.isCallExpression(k) && /^use[A-Z]/.test(k.expression.getText(s))) || !!ts.forEachChild(k, (c) => hook(c) || undefined));
  const walk = (n: ts.Node): void => {
    if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body && ts.isBlock(n.body)) {
      let gone = false;
      for (const st of n.body.statements) {
        if (gone && hook(st)) out.push(`${name}:${s.getLineAndCharacterOfPosition(st.getStart(s)).line + 1}`);
        if (ts.isIfStatement(st) && /\breturn\b/.test(st.thenStatement.getText(s))) gone = true;
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(s);
  return out;
}
it("finds one", () => expect(late("x.tsx", "function A(){ if (!x) return null; const r = useRef(0); return r; }")).toHaveLength(1));
it("no screen has a hook after an early return", () => expect(files("src/renderer").flatMap((f) => late(f, fs.readFileSync(f, "utf8")))).toEqual([]));
