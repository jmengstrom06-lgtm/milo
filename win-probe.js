function run(argv) {
  ObjC.import("CoreGraphics");
  const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0));
  const out = [];
  for (let i = 0; i < list.count; i++) {
    const w = ObjC.deepUnwrap(list.objectAtIndex(i)), b = w.kCGWindowBounds;
    if (!b || w.kCGWindowAlpha === 0 || w.kCGWindowLayer !== 0 || String(w.kCGWindowOwnerPID) === argv[0]) continue;
    out.push({ id: w.kCGWindowNumber, app: w.kCGWindowOwnerName || "", title: w.kCGWindowName || "", box: { x: b.X, y: b.Y, width: b.Width, height: b.Height } });
  }
  return JSON.stringify(out);
}