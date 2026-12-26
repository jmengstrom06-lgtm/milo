// Milo drawn flat (plain 2D canvas): the same pose with no graphics card work. Used when WebGL2 isn't there, and as the
// lighter body for the always-on overlay if the 3D one costs too much battery (MILO_BLOCK=flat).
import type { BlockPose } from "./pose";
import type { BlockRenderer, BlockView } from "./figure";

const INK = "#0b0813";
const RIM = "rgba(150,118,235,0.9)";

export function drawFlat(c: CanvasRenderingContext2D, s: BlockPose, v: BlockView) {
  const u = v.unit;
  const turn = Math.sin(s.yaw);
  const front = Math.cos(s.yaw) > 0;
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };
  const solid = () => {
    c.fillStyle = INK;
    c.strokeStyle = RIM;
    c.lineWidth = 1.6 / u;
    c.stroke();
    c.fill();
  };
  c.save();
  c.translate(v.ox, v.oy);
  c.scale(u, -u); // up is up, one unit is one body unit, the ground is y = 0
  c.translate(0, s.hop);
  // legs behind when standing, in front when he sits
  const leg = (i: number) => {
    const a = s.step + i * Math.PI;
    const x = (i ? 0.42 : -0.42) + Math.sin(a) * s.walk * 0.24 * Math.sign(turn || 1);
    const y = Math.max(0, Math.cos(a)) * 0.1 * s.walk;
    rr(x - 0.22, y, 0.44, 0.46 - s.sit * 0.02, 0.1);
    solid();
  };
  if (s.sit < 0.5) [0, 1].forEach(leg);
  c.save();
  c.translate(s.sway, 0.4 + s.bob - s.sit * 0.37);
  c.rotate(s.roll);
  c.scale(1 + (1 - s.sq) * 0.5, s.sq);
  // the light behind his missing corner
  if (s.glow > 0.02) {
    const R = 0.7 + s.glow * 0.75;
    const g = c.createRadialGradient(0.5, 1.5, 0, 0.5, 1.5, R);
    const a = Math.min(0.9, s.glow * 0.7);
    g.addColorStop(0, `rgba(205,178,255,${a})`);
    g.addColorStop(0.3, `rgba(140,95,255,${a * 0.45})`);
    g.addColorStop(1, "rgba(90,50,220,0)");
    c.fillStyle = g;
    c.fillRect(0.5 - R, 1.5 - R, R * 2, R * 2);
  }
  const typing = Math.max(s.typeL, s.typeR) > 0 ? 1 : 0;
  const busy = Math.min(1, s.hold + typing * 0.9);
  const arm = (i: number) => {
    const d = i ? 1 : -1;
    const lift = i ? s.raise : 0;
    c.save();
    c.translate((1.02 - busy * 0.26 - lift * 0.14) * d, 0.86 - busy * 0.24 + (i ? s.typeR : s.typeL) * -0.1);
    c.rotate(d * (0.1 + lift * 2.1));
    rr(-0.12, -0.55 + busy * 0.18, 0.24, 0.62 - busy * 0.18, 0.1);
    solid();
    c.restore();
  };
  if (busy < 0.5) [0, 1].forEach(arm);
  c.beginPath();
  const path: [number, number, number][] = [[0.92, 0, 0.2], [0.88, 1.3, 0.07], [0.3, 1.3, 0.05], [0.3, 1.84, 0.07], [-0.86, 1.84, 0.2], [-0.92, 0, 0.2]];
  path.forEach(([x, y, r], i) => {
    const [nx, ny] = path[(i + 1) % path.length];
    if (!i) c.moveTo(0, 0); // from the middle of his base, around
    if (i < path.length - 1) c.arcTo(x, y, nx, ny, r);
    else c.arcTo(x, y, 0, 0, r);
  });
  c.closePath();
  solid();
  // the lit corner
  c.strokeStyle = `rgba(${Math.round(120 + 60 * Math.min(1, s.glow))},${Math.round(84 + 60 * Math.min(1, s.glow))},255,${0.3 + 0.7 * Math.min(1, s.glow)})`;
  c.lineWidth = 0.08;
  c.lineCap = c.lineJoin = "round";
  c.beginPath();
  c.moveTo(0.35, 1.74);
  c.lineTo(0.35, 1.35);
  c.lineTo(0.8, 1.35);
  c.stroke();
  if (front) {
    c.fillStyle = "#b99bff";
    [-0.37, 0.21].forEach((x, i) => {
      const open = i ? s.eyeR : s.eyeL;
      const ex = x + s.lookX * 0.12 + turn * 0.34;
      const ey = 0.74 + s.lookY * 0.1 + (1 - Math.min(1, open)) * 0.12;
      const d = i ? -1 : 1;
      c.beginPath();
      c.moveTo(ex - 0.115, ey);
      c.lineTo(ex + 0.115, ey);
      c.lineTo(ex + 0.115, ey + (d > 0 ? 0.4 : 0.436) * open);
      c.lineTo(ex - 0.115, ey + (d > 0 ? 0.436 : 0.4) * open);
      c.closePath();
      c.fill();
    });
  }
  if (s.hold > 0.04) {
    c.save();
    c.translate(0, 0.2);
    c.scale(s.hold, s.hold);
    c.fillStyle = "#e9e1ff";
    rr(-0.56, -0.42, 1.12, 0.84, 0.06);
    c.fill();
    c.fillStyle = "#7a56e0";
    for (const [w, y] of [[0.6, 0.22], [0.8, 0.08], [0.72, -0.06], [0.44, -0.2]]) c.fillRect(-0.4, y - 0.022, w, 0.045);
    c.restore();
  }
  if (busy >= 0.5) [0, 1].forEach(arm);
  c.restore();
  if (s.sit >= 0.5) [0, 1].forEach(leg);
  c.restore();
}

export function createFlat(canvas: HTMLCanvasElement): BlockRenderer | null {
  const c = canvas.getContext("2d");
  if (!c) return null;
  let W = 1;
  let H = 1;
  let D = 1;
  const draw = (p: BlockPose, v: BlockView) => {
    c.setTransform(D, 0, 0, D, 0, 0);
    c.clearRect(0, 0, W, H);
    drawFlat(c, p, v);
  };
  return {
    kind: "flat",
    resize(w, h, dpr) {
      W = w;
      H = h;
      D = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    },
    draw,
    probe(p, v) {
      draw(p, v);
      const px = c.getImageData(0, 0, canvas.width, canvas.height).data;
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 24) n++;
      return n;
    },
    lost: () => false,
    dispose() {},
  };
}
