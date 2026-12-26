// Milo in 3D (three.js, WebGL2): draws one BlockPose on a see-through canvas. Black with purple light along his edges,
// so he shows on a dark screen and on a white one. No shadows, no post effects: about 14 small meshes.
import * as T from "three";
import type { BlockPose } from "./pose";

/** Where he stands on the canvas (CSS px) and how big one body unit is. He is about 2.3 units tall. */
export type BlockView = { ox: number; oy: number; unit: number };
export type BlockRenderer = {
  kind: "webgl2" | "flat";
  resize(w: number, h: number, dpr: number): void;
  draw(p: BlockPose, v: BlockView): void;
  /** how many pixels he covers right now (tests: he is really there) */
  probe(p: BlockPose, v: BlockView): number;
  lost(): boolean;
  dispose(): void;
};

type P3 = [number, number, number];
/** the missing corner starts here (body units) */
const CX = 0.3;
const CY = 1.3;

function rounded(pts: P3[]): T.Shape {
  const s = new T.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [a, b, r] = pts[i];
    const p = pts[(i + n - 1) % n];
    const q = pts[(i + 1) % n];
    const u = Math.hypot(p[0] - a, p[1] - b);
    const v = Math.hypot(q[0] - a, q[1] - b);
    const x = a + ((p[0] - a) / u) * r;
    const y = b + ((p[1] - b) / u) * r;
    if (i) s.lineTo(x, y);
    else s.moveTo(x, y);
    s.quadraticCurveTo(a, b, a + ((q[0] - a) / v) * r, b + ((q[1] - b) / v) * r);
  }
  s.closePath();
  return s;
}
function slab(pts: P3[], depth: number, bevel: number): T.BufferGeometry {
  const g = new T.ExtrudeGeometry(rounded(pts), { depth: depth - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 6, curveSegments: 8 });
  g.translate(0, 0, -(depth - 2 * bevel) / 2);
  return g;
}
const brick = (w: number, h: number, d: number, r: number) =>
  slab([[-w / 2, -h / 2, r], [w / 2, -h / 2, r], [w / 2, h / 2, r], [-w / 2, h / 2, r]], d, Math.min(r, 0.07));

function glowTexture(): T.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(200,170,255,.95)");
  g.addColorStop(0.25, "rgba(140,95,255,.42)");
  g.addColorStop(1, "rgba(90,50,220,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace; // without this the violet washes out to gray
  return t;
}

/** null when this computer can't do WebGL2 (the caller falls back to the flat body) */
export function createFigure(canvas: HTMLCanvasElement): BlockRenderer | null {
  let r: T.WebGLRenderer;
  try {
    r = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power", preserveDrawingBuffer: false });
  } catch {
    return null;
  }
  r.setClearColor(0, 0);
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  const trash: { dispose(): void }[] = [];
  const keep = <X extends { dispose(): void }>(x: X) => (trash.push(x), x);

  const scene = new T.Scene();
  // a small studio of soft panels: this is what puts an edge on something black
  const studio = new T.Scene();
  studio.background = new T.Color("#0a0712");
  const panel = (color: string, k: number, x: number, y: number, z: number, w: number, h: number) => {
    const m = new T.Mesh(keep(new T.PlaneGeometry(w, h)), keep(new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(k), side: T.DoubleSide })));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    studio.add(m);
  };
  panel("#a88bff", 13, -7, 2, -3.5, 1.6, 9);
  panel("#8a5cff", 9, 7, 2, -3.5, 1.6, 8);
  panel("#e9e0ff", 5, -1, 8, 1, 6, 2.5);
  panel("#6a4be0", 0.9, 0, 2, 10, 14, 8);
  const pmrem = new T.PMREMGenerator(r);
  const env = keep(pmrem.fromScene(studio, 0.03));
  pmrem.dispose();
  scene.environment = env.texture;
  const key = new T.DirectionalLight("#dccfff", 0.8);
  key.position.set(-3, 5, 5);
  scene.add(key);

  const ink = keep(new T.MeshPhysicalMaterial({ color: "#0b0813", roughness: 0.55, clearcoat: 0.12, clearcoatRoughness: 0.5 }));
  const eyeMat = keep(new T.MeshBasicMaterial({ color: "#b99bff", toneMapped: false }));
  const linMat = keep(new T.MeshBasicMaterial({ color: "#9a6bff", toneMapped: false, vertexColors: true }));

  const lining = keep(slab([[CX - 0.02, CY - 0.02, 0.02], [0.8, CY - 0.02, 0.02], [0.8, CY + 0.05, 0.02], [CX + 0.05, CY + 0.05, 0.02], [CX + 0.05, 1.76, 0.02], [CX - 0.02, 1.76, 0.02]], 0.96, 0.012));
  {
    const p = lining.attributes.position;
    const c: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const k = Math.max(0.22, 1.12 - Math.max(p.getX(i) - CX, p.getY(i) - CY) * 1.75); // brightest deep in the corner
      c.push(k, k * k * 0.9 + 0.06, Math.min(1.1, k * 1.1 + 0.1));
    }
    lining.setAttribute("color", new T.Float32BufferAttribute(c, 3));
  }
  const body = keep(slab([[-0.92, 0, 0.2], [0.92, 0, 0.2], [0.88, CY, 0.07], [CX, CY, 0.05], [CX, 1.84, 0.07], [-0.86, 1.84, 0.2]], 1.16, 0.09));
  const eye = keep(slab([[-0.115, 0, 0.055], [0.115, 0, 0.055], [0.115, 0.4, 0.03], [-0.115, 0.436, 0.03]], 0.05, 0.01));
  const leg = keep(brick(0.44, 0.46, 0.52, 0.1));
  leg.translate(0, -0.19, 0);
  const arm = keep(brick(0.24, 0.62, 0.34, 0.1));
  arm.translate(0, -0.24, 0);

  const root = new T.Group();
  const rig = new T.Group();
  const up = new T.Group();
  scene.add(root);
  root.add(rig);
  rig.add(up);
  const add = (g: T.BufferGeometry, m: T.Material, to: T.Object3D) => {
    const o = new T.Mesh(g, m);
    to.add(o);
    return o;
  };
  add(body, ink, up);
  add(lining, linMat, up);
  const eyes = [-0.37, 0.21].map((x, i) => {
    const g = new T.Group();
    up.add(g);
    const m = add(eye, eyeMat, g);
    if (i) m.scale.x = -1;
    return { g, m, x };
  });
  const legs = [-0.42, 0.42].map((x) => {
    const o = add(leg, ink, rig);
    o.position.x = x;
    return o;
  });
  const arms = [-1.02, 1.02].map(() => add(arm, ink, up));
  const glow = new T.Sprite(keep(new T.SpriteMaterial({ map: keep(glowTexture()), blending: T.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false })));
  glow.position.set(0.5, 1.5, -0.62);
  up.add(glow);
  const lamp = new T.PointLight("#8a5cff", 3, 4, 1.6);
  lamp.position.set(0.62, 1.62, 0.35);
  up.add(lamp);
  const page = new T.Group();
  add(keep(brick(1.12, 0.84, 0.05, 0.05)), keep(new T.MeshBasicMaterial({ color: "#e9e1ff", toneMapped: false })), page);
  const line = keep(new T.BoxGeometry(1, 0.045, 0.01));
  const lineMat = keep(new T.MeshBasicMaterial({ color: "#7a56e0", toneMapped: false }));
  for (const [w, y] of [[0.6, 0.22], [0.8, 0.08], [0.72, -0.06], [0.44, -0.2]]) {
    const l = add(line, lineMat, page);
    l.scale.x = w;
    l.position.set(-0.4 + w / 2, y, 0.03);
  }
  page.position.set(0, 0.2, 0.95);
  up.add(page);

  const cam = new T.PerspectiveCamera();
  const EYE = 1.35; // camera height, straight ahead: his feet stay exactly on the line
  const DIST = 9.2;
  cam.position.set(0, EYE, DIST);
  let W = 1;
  let H = 1;

  const pose = (s: BlockPose) => {
    root.rotation.y = s.yaw;
    rig.position.y = s.hop;
    up.position.set(s.sway, 0.4 + s.bob - s.sit * 0.37, 0);
    up.scale.set(1 + (1 - s.sq) * 0.5, s.sq, 1 + (1 - s.sq) * 0.5);
    up.rotation.set(s.nod, 0, s.roll);
    legs.forEach((l, i) => {
      const a = s.step + i * Math.PI;
      l.rotation.x = -Math.sin(a) * s.walk * 0.75 - s.sit * 1.42;
      l.position.y = 0.42 + Math.max(0, Math.cos(a)) * 0.1 * s.walk - s.sit * 0.18;
      l.position.z = s.sit * 0.42;
    });
    arms.forEach((o, i) => {
      const d = i ? 1 : -1;
      const type = i ? s.typeR : s.typeL;
      const typing = Math.max(s.typeL, s.typeR) > 0 ? 1 : 0;
      const lift = i ? s.raise : 0;
      const busy = Math.min(1, s.hold + typing * 0.9);
      o.rotation.x = Math.sin(s.step + i * Math.PI + Math.PI) * s.walk * 0.7 * (1 - busy) - busy * 1.2 + type * 0.4 - s.sit * 0.25 * (1 - busy) - lift * 0.5;
      o.rotation.z = d * (0.1 + lift * 2.1);
      o.position.set((1.02 - busy * 0.3 - lift * 0.16) * d, 0.86 - busy * 0.2 + lift * 0.12, 0.05 + busy * 0.42);
    });
    eyes.forEach((e, i) => {
      const open = i ? s.eyeR : s.eyeL;
      e.g.position.set(e.x + s.lookX * 0.12, 0.74 + s.lookY * 0.1, 0.58);
      e.m.scale.y = open;
      e.m.position.y = (1 - Math.min(1, open)) * 0.12;
    });
    const g = s.glow;
    linMat.color.set("#9a6bff").multiplyScalar(0.22 + Math.min(1.25, g) * 1.05);
    glow.scale.setScalar(1.2 + g * 1.7);
    glow.material.opacity = Math.min(0.9, g * 0.75);
    lamp.intensity = g * 6.5;
    page.visible = s.hold > 0.04;
    page.scale.setScalar(Math.max(0.01, s.hold));
  };
  const aim = (v: BlockView) => {
    const near = 1;
    const k = near / DIST / v.unit;
    cam.projectionMatrix.makePerspective(-v.ox * k, (W - v.ox) * k, (v.oy - EYE * v.unit) * k, (v.oy - H - EYE * v.unit) * k, near, 40);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  };
  const draw = (p: BlockPose, v: BlockView) => {
    pose(p);
    aim(v);
    r.render(scene, cam);
  };
  return {
    kind: "webgl2",
    resize(w, h, dpr) {
      W = w;
      H = h;
      r.setPixelRatio(dpr);
      r.setSize(w, h, false);
    },
    draw,
    probe(p, v) {
      draw(p, v); // read back in the same task, before the picture is handed to the screen
      const gl = r.getContext();
      const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 24) n++;
      return n;
    },
    lost: () => r.getContext().isContextLost(),
    dispose() {
      for (const t of trash) t.dispose();
      r.dispose();
    },
  };
}
