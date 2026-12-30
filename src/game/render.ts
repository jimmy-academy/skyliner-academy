// Canvas renderer. A static night-map layer (coast, relief, city lights,
// airport, bridges, rails) is cached to an offscreen canvas and re-used while
// the camera moves; everything live is drawn on top each frame.

import { NET, Edge, U, Line } from './network';
import { RUNWAYS, TERMINALS, ROAD_BRIDGES, TCL_MAP, MapDef, ll } from './mapdata';
import { Pt, clamp } from './geom';
import { Sim, Train, Zone, PAX, DRL_CAP, DRL_LOOP, DRL_GAUGE, platCap, Trav, DepotTrain } from './sim';

export interface Cam {
  cx: number;
  cy: number;
  z: number;
  rot: number;
}

export interface DragUI {
  sx: number;
  sy: number;
  px: number;
  py: number;
  zones: Zone[];
  hot: Zone | null;
  line: Line;
  /** station whose direction targets are opened out, because the finger is near it */
  near: string | null;
}

export interface UI {
  drag: DragUI | null;
  interacting: boolean;
  time: number;
  demo: boolean;
  /** screen y just below the top bar, for messages that must stay clear of it */
  top: number;
  /** the train whose details are shown (tapped by the player), and until when */
  info: { id: number; until: number } | null;
}

const FONT = '"PingFang HK","PingFang TC","Noto Sans TC","Microsoft JhengHei","Heiti TC","WenQuanYi Zen Hei",system-ui,sans-serif';
const MONO = '"SF Pro Rounded",ui-rounded,"DIN Alternate","Avenir Next Condensed","Helvetica Neue",system-ui,sans-serif';

const COL = {
  bg: '#060e1c',
  A: '#00B4C0',
  T: '#FF9933',
  Alite: '#7ff1f7',
  Tlite: '#ffcb8a',
  S: '#EAF2FF',
  warn: '#FFC247',
  bad: '#FF4D5E',
  ok: '#3DF29A',
};
const RGB: Record<string, string> = { A: '0,180,192', T: '255,153,51', S: '234,242,255', D: '120,142,176', X: '176,196,226' };

/** Train and marker shades of one line. */
interface LinePal {
  col: string; lite: string; glow: string; body: string; bright: string; cross: string;
  pale: number[]; crossPale: number[]; paleHex: string; chip: string; chipInk: string;
}
const PALS: Record<string, Record<Line, LinePal>> = {
  tcl: {
    A: {
      col: '#00B4C0', lite: '#7ff1f7', glow: '0,200,214', body: '#0a9aa6', bright: '#12b6c2', cross: '#00d9e6',
      pale: [213, 251, 255], crossPale: [150, 240, 246], paleHex: '#d5fbff', chip: '#0aa3ae', chipInk: 'rgba(214,252,255,0.8)',
    },
    T: {
      col: '#FF9933', lite: '#ffcb8a', glow: '255,160,60', body: '#ee8620', bright: '#ff9a36', cross: '#ffa23e',
      pale: [255, 240, 216], crossPale: [255, 214, 160], paleHex: '#fff0d8', chip: '#f08a24', chipInk: 'rgba(255,238,210,0.8)',
    },
  },
  eal: {
    // Lok Ma Chau services
    A: {
      col: '#9B8CFF', lite: '#cfc6ff', glow: '165,150,255', body: '#7d6ee6', bright: '#a295ff', cross: '#b9aeff',
      pale: [238, 234, 255], crossPale: [205, 196, 255], paleHex: '#eeeaff', chip: '#8172e8', chipInk: 'rgba(238,234,255,0.85)',
    },
    // Lo Wu services, in East Rail Line blue
    T: {
      col: '#53B7E8', lite: '#a8dcf7', glow: '96,190,240', body: '#3c9fd6', bright: '#5cbdf0', cross: '#7fd0ff',
      pale: [224, 243, 255], crossPale: [170, 220, 250], paleHex: '#e0f3ff', chip: '#3f9fd4', chipInk: 'rgba(226,244,255,0.85)',
    },
  },
};
// Light Rail: gold for 614P, green for 615P
PALS.lrt = {
  A: {
    col: '#E0B028', lite: '#ffe08a', glow: '236,190,60', body: '#c99a18', bright: '#f0c040', cross: '#ffd766',
    pale: [255, 246, 214], crossPale: [255, 232, 160], paleHex: '#fff6d6', chip: '#c99a18', chipInk: 'rgba(255,246,214,0.85)',
  },
  T: {
    col: '#3CC7A0', lite: '#9cf0d4', glow: '70,210,170', body: '#26a886', bright: '#4ad6b0', cross: '#7fe6c6',
    pale: [224, 250, 242], crossPale: [170, 236, 216], paleHex: '#e0faf2', chip: '#28aa88', chipInk: 'rgba(224,250,242,0.85)',
  },
};
// Tseung Kwan O Line: colours of the platform indicator lights
PALS.tkl = {
  A: {
    col: '#7C83FF', lite: '#c3c7ff', glow: '140,146,255', body: '#666ee8', bright: '#8a91ff', cross: '#a3a9ff',
    pale: [232, 234, 255], crossPale: [196, 200, 255], paleHex: '#e8eaff', chip: '#6a72ea', chipInk: 'rgba(232,234,255,0.85)',
  },
  T: {
    col: '#F5A13C', lite: '#ffd08a', glow: '255,170,70', body: '#e58f26', bright: '#ffab45', cross: '#ffb65c',
    pale: [255, 240, 214], crossPale: [255, 216, 160], paleHex: '#fff0d6', chip: '#e6902a', chipInk: 'rgba(255,240,214,0.85)',
  },
};
let LP: Record<Line, LinePal> = PALS.tcl;
let MAP: MapDef = TCL_MAP;

/** Everything that differs between the night map and the daytime map. */
interface Theme {
  day: boolean;
  blend: GlobalCompositeOperation;
  bg: string;
  poolEnd: string;
  pools: string[];
  shelf: [number, string][];
  coast: string;
  land: string;
  rim1: string;
  rim2: string;
  contour: string;
  warm: string;
  cool: string;
  dotWarm: string;
  dotCool: string;
  gridGlow: number;
  gridLine: number;
  gridDot: number;
  areaWater: string;
  areaLand: string;
  apron: string;
  taxi: string;
  asphalt: string;
  rwEdge: string;
  rwCentre: string;
  approach: string;
  termGlow: string;
  termEdge: string;
  termFill: string;
  shedFill: string;
  shedEdge: string;
  yard: string;
  deckEdge: string;
  deckFill: string;
  cable: string;
  roadBridge: string;
  rail: Record<string, string>;
  ink: string;
  inkOver: string;
  inkDim: string;
  halo: string;
  toneA: string;
  toneT: string;
  warn: string;
  bad: string;
  gaugeBg: string;
  ringA: string;
  ringT: string;
  mast: string;
  ui: string;
  wind: string;
  badgeBg: string;
  badgeHot: string;
  drl: string;
  toneD: string;
}

const NIGHT: Theme = {
  day: false, blend: 'lighter', bg: '#060e1c', poolEnd: 'rgba(6,14,28,0)',
  pools: ['rgba(26,62,112,0.55)', 'rgba(18,52,98,0.5)', 'rgba(16,50,92,0.5)', 'rgba(12,34,70,0.4)'],
  shelf: [
    [2.8, 'rgba(34,92,156,0.022)'], [2.3, 'rgba(34,92,156,0.024)'], [1.85, 'rgba(36,98,164,0.026)'],
    [1.45, 'rgba(38,104,170,0.028)'], [1.1, 'rgba(42,112,178,0.03)'], [0.8, 'rgba(46,120,186,0.034)'],
    [0.55, 'rgba(54,132,198,0.04)'], [0.34, 'rgba(66,146,210,0.05)'], [0.18, 'rgba(84,164,224,0.07)'],
  ],
  coast: 'rgba(132,204,244,0.75)', land: '#111c2c', rim1: 'rgba(96,150,204,0.07)', rim2: 'rgba(120,176,224,0.08)',
  contour: '136,180,214', warm: '255,190,112', cool: '176,212,255', dotWarm: '255,220,170', dotCool: '214,232,255',
  gridGlow: 0.16, gridLine: 0.13, gridDot: 1,
  areaWater: 'rgba(120,170,220,0.26)', areaLand: 'rgba(190,210,235,0.2)',
  apron: 'rgba(40,62,92,0.28)', taxi: 'rgba(96,150,255,0.7)', asphalt: '#070c15', rwEdge: 'rgba(255,236,196,0.8)',
  rwCentre: 'rgba(255,255,255,0.55)', approach: 'rgba(255,244,214,0.75)',
  termGlow: 'rgba(120,190,255,0.07)', termEdge: 'rgba(168,214,255,0.7)', termFill: '#1a2a40',
  shedFill: 'rgba(86,118,160,0.16)', shedEdge: 'rgba(150,190,235,0.35)', yard: 'rgba(150,172,206,0.5)',
  deckEdge: 'rgba(150,200,240,0.4)', deckFill: '#0b1420', cable: '255,208,132', roadBridge: 'rgba(150,180,215,0.35)',
  rail: RGB,
  ink: '#f1f6ff', inkOver: '#ffd0d4', inkDim: 'rgba(170,190,215,0.5)', halo: 'rgba(6,12,24,0.9)',
  toneA: '#7ff1f7', toneT: '#ffcb8a', warn: '#FFC247', bad: '255,96,110', gaugeBg: 'rgba(255,255,255,0.16)',
  ringA: '127,241,247', ringT: '255,203,138', mast: 'rgba(220,232,250,0.6)', ui: '255,255,255', wind: '214,236,255',
  badgeBg: 'rgba(8,16,30,0.86)', badgeHot: '#06101e', drl: '241,115,172', toneD: '#ff9cc8',
};

const DAY: Theme = {
  day: true, blend: 'source-over', bg: '#9ccbe3', poolEnd: 'rgba(156,203,227,0)',
  pools: ['rgba(196,230,244,0.7)', 'rgba(186,224,240,0.6)', 'rgba(190,226,242,0.6)', 'rgba(176,218,238,0.5)'],
  shelf: [
    [2.8, 'rgba(255,255,255,0.03)'], [2.3, 'rgba(255,255,255,0.035)'], [1.85, 'rgba(255,255,255,0.04)'],
    [1.45, 'rgba(255,255,255,0.045)'], [1.1, 'rgba(255,255,255,0.05)'], [0.8, 'rgba(255,255,255,0.06)'],
    [0.55, 'rgba(255,255,255,0.07)'], [0.34, 'rgba(255,255,255,0.09)'], [0.18, 'rgba(255,255,255,0.12)'],
  ],
  coast: 'rgba(58,110,140,0.6)', land: '#e6ecdf', rim1: 'rgba(255,255,255,0.22)', rim2: 'rgba(240,232,200,0.5)',
  contour: '92,128,92', warm: '150,138,120', cool: '104,122,150', dotWarm: '255,255,255', dotCool: '255,255,255',
  gridGlow: 0.24, gridLine: 0.36, gridDot: 0.9,
  areaWater: 'rgba(36,88,128,0.42)', areaLand: 'rgba(56,76,64,0.34)',
  apron: 'rgba(150,158,170,0.45)', taxi: 'rgba(70,100,170,0.5)', asphalt: '#59616e', rwEdge: 'rgba(255,255,255,0.9)',
  rwCentre: 'rgba(255,255,255,0.85)', approach: 'rgba(90,100,120,0.6)',
  termGlow: 'rgba(20,40,70,0.08)', termEdge: 'rgba(70,92,124,0.85)', termFill: '#f6f8fb',
  shedFill: 'rgba(110,128,156,0.26)', shedEdge: 'rgba(70,92,124,0.6)', yard: 'rgba(86,100,126,0.7)',
  deckEdge: 'rgba(60,84,116,0.7)', deckFill: '#cfd7e0', cable: '74,90,116', roadBridge: 'rgba(80,100,130,0.5)',
  rail: { A: '0,146,160', T: '232,118,8', S: '52,64,86', D: '116,128,148', X: '104,118,142' },
  ink: '#14213a', inkOver: '#c2182c', inkDim: 'rgba(40,56,84,0.5)', halo: 'rgba(255,255,255,0.92)',
  toneA: '#007d8a', toneT: '#bd5e06', warn: '#a86a00', bad: '212,28,48', gaugeBg: 'rgba(20,40,70,0.2)',
  ringA: '0,125,138', ringT: '189,94,6', mast: 'rgba(40,56,84,0.7)', ui: '18,40,70', wind: '70,100,140',
  badgeBg: 'rgba(255,255,255,0.95)', badgeHot: '#ffffff', drl: '206,52,126', toneD: '#b81c68',
};

let TH: Theme = NIGHT;
const DAY_ZONE: Record<string, string> = {
  '#7ff1f7': '#007d8a', '#ffcb8a': '#bd5e06', '#eaf4ff': '#1d3557', '#FFC247': '#a86a00',
  '#a9c4ff': '#35508f', '#9fe8ff': '#0b6fa8', '#d7c8ff': '#5b3fb0',
};

let LAND_ALL: Pt[][] = [...MAP.lands.map((l) => l.pts), NET.yardOutline];

/** Point the map, the line colours and both themes at the network now in play. */
function applyNet() {
  MAP = NET.map;
  LP = PALS[NET.id];
  LAND_ALL = [...MAP.lands.map((l) => l.pts), ...(NET.yardOutline.length ? [NET.yardOutline] : [])];
  const info = NET.info;
  COL.A = LP.A.col;
  COL.T = LP.T.col;
  COL.Alite = LP.A.lite;
  COL.Tlite = LP.T.lite;
  RGB.A = info.line.A.night.rail;
  RGB.T = info.line.T.night.rail;
  RGB.S = info.shared.night;
  NIGHT.toneA = info.line.A.night.tone;
  NIGHT.toneT = info.line.T.night.tone;
  NIGHT.ringA = info.line.A.night.ring;
  NIGHT.ringT = info.line.T.night.ring;
  DAY.rail.A = info.line.A.day.rail;
  DAY.rail.T = info.line.T.day.rail;
  DAY.rail.S = info.shared.day;
  DAY.toneA = info.line.A.day.tone;
  DAY.toneT = info.line.T.day.tone;
  DAY.ringA = info.line.A.day.ring;
  DAY.ringT = info.line.T.day.ring;
  DAY_ZONE[LP.A.lite] = info.line.A.day.tone;
  DAY_ZONE[LP.T.lite] = info.line.T.day.tone;
}

function trace(ctx: CanvasRenderingContext2D, pts: Pt[], close = false) {
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  if (close) ctx.closePath();
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const usableLine = (line: Line) => `rgba(${line === 'A' ? TH.ringA : TH.ringT},0.55)`;

function glowSprite(rgb: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, `rgba(${rgb},0.85)`);
  gr.addColorStop(0.35, `rgba(${rgb},0.32)`);
  gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return c;
}

function beamSprite(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(0, 32, 0, 0, 32, 96);
  gr.addColorStop(0, 'rgba(255,250,230,0.9)');
  gr.addColorStop(0.3, 'rgba(255,246,220,0.3)');
  gr.addColorStop(1, 'rgba(255,246,220,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(0, 32);
  g.lineTo(96, 4);
  g.lineTo(96, 60);
  g.closePath();
  g.fill();
  return c;
}

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  W = 0;
  H = 0;
  dpr = 1;
  cam: Cam = { cx: 0, cy: 0, z: 30, rot: 0 };
  private base: HTMLCanvasElement | null = null;
  private baseCam: Cam | null = null;
  private baseAt = 0;
  private glow: Record<string, HTMLCanvasElement>;
  private beam: HTMLCanvasElement;
  private cos = 1;
  private sin = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.glow = {
      A: glowSprite('0,200,214'),
      T: glowSprite('255,160,60'),
      W: glowSprite('235,244,255'),
      D: glowSprite('24,52,92'),
      P: glowSprite('241,115,172'),
      R: glowSprite('255,70,90'),
      Y: glowSprite('255,196,70'),
      G: glowSprite('60,242,154'),
    };
    this.beam = beamSprite();
  }

  resize(W: number, H: number, dpr: number) {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.baseCam = null;
  }

  invalidate() {
    this.baseCam = null;
  }

  setDay(day: boolean) {
    TH = day ? DAY : NIGHT;
    this.baseCam = null;
  }

  /** Call after switching network: new map, new line colours. */
  setNet() {
    applyNet();
    this.glow.A = glowSprite(LP.A.glow);
    this.glow.T = glowSprite(LP.T.glow);
    this.baseCam = null;
  }

  w2s(x: number, y: number): Pt {
    const c = this.cam;
    const dx = x - c.cx;
    const dy = y - c.cy;
    return { x: this.W / 2 + (dx * this.cos - dy * this.sin) * c.z, y: this.H / 2 + (dx * this.sin + dy * this.cos) * c.z };
  }

  s2w(sx: number, sy: number): Pt {
    const c = this.cam;
    const u = (sx - this.W / 2) / c.z;
    const v = (sy - this.H / 2) / c.z;
    return { x: c.cx + u * this.cos + v * this.sin, y: c.cy - u * this.sin + v * this.cos };
  }

  private world(ctx: CanvasRenderingContext2D, cam: Cam, W: number, H: number, k: number) {
    const c = Math.cos(cam.rot) * cam.z * k;
    const s = Math.sin(cam.rot) * cam.z * k;
    ctx.setTransform(c, s, -s, c, k * (W / 2) - (cam.cx * c - cam.cy * s), k * (H / 2) - (cam.cx * s + cam.cy * c));
  }

  // =============================================================== base map

  private drawBase(ctx: CanvasRenderingContext2D, cam: Cam, W: number, H: number, k: number) {
    const px = 1 / cam.z;
    const cs = Math.cos(cam.rot);
    const sn = Math.sin(cam.rot);
    const toS = (p: Pt) => ({
      x: W / 2 + ((p.x - cam.cx) * cs - (p.y - cam.cy) * sn) * cam.z,
      y: H / 2 + ((p.x - cam.cx) * sn + (p.y - cam.cy) * cs) * cam.z,
    });

    // ---- water
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = TH.bg;
    ctx.fillRect(0, 0, W, H);
    const pool = (lon: number, lat: number, r: number, col: string) => {
      const p = toS((MAP.proj || ll)(lon, lat));
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * cam.z);
      g.addColorStop(0, col);
      g.addColorStop(1, TH.poolEnd);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    };
    MAP.pools.forEach(([lon, lat, r], i) => pool(lon, lat, r, TH.pools[i % TH.pools.length]));

    this.world(ctx, cam, W, H, k);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // ---- coastal shelf glow (drawn under the land so only the seaward half shows)
    const landPath = new Path2D();
    for (const pts of LAND_ALL) {
      landPath.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) landPath.lineTo(pts[i].x, pts[i].y);
      landPath.closePath();
    }
    const shelf = TH.shelf;
    for (const [w, c] of shelf) {
      ctx.lineWidth = w;
      ctx.strokeStyle = c;
      ctx.stroke(landPath);
    }
    ctx.lineWidth = Math.max(2.4 * px, 0.035);
    ctx.strokeStyle = TH.coast;
    ctx.stroke(landPath);

    // ---- land
    ctx.fillStyle = TH.land;
    ctx.fill(landPath);

    ctx.save();
    ctx.clip(landPath);
    // inner rim light
    ctx.lineWidth = 0.42;
    ctx.strokeStyle = TH.rim1;
    ctx.stroke(landPath);
    ctx.lineWidth = 0.16;
    ctx.strokeStyle = TH.rim2;
    ctx.stroke(landPath);

    // topographic contours
    ctx.lineWidth = Math.max(px, 0.012);
    for (const h of MAP.hills) {
      for (let r = 1; r <= h.rings; r++) {
        const rad = h.r * Math.pow(r / h.rings, 0.85);
        ctx.beginPath();
        for (let i = 0; i <= 48; i++) {
          const a = (i / 48) * Math.PI * 2;
          const w = 1 + 0.16 * Math.sin(3 * a + h.seed) + 0.09 * Math.sin(5 * a + h.seed * 2.1) + 0.05 * Math.sin(9 * a + h.seed * 0.7);
          const rx = Math.cos(a) * rad * w * h.ax;
          const ry = (Math.sin(a) * rad * w) / Math.sqrt(h.ax);
          const ca = Math.cos(h.seed * 0.9);
          const sa = Math.sin(h.seed * 0.9);
          const x = h.c.x + rx * ca - ry * sa;
          const y = h.c.y + rx * sa + ry * ca;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${TH.contour},${(TH.day ? 0.1 : 0.05) + 0.07 * (1 - r / h.rings)})`;
        ctx.stroke();
      }
    }

    // city light grids
    for (const g of MAP.grids) {
      ctx.save();
      ctx.translate(g.c.x, g.c.y);
      ctx.rotate(g.ang);
      const warm = g.cool ? TH.cool : TH.warm;
      const hw = g.w / 2;
      const hh = g.h / 2;
      const rad = Math.max(hw, hh) * 1.5;
      const gl = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
      gl.addColorStop(0, `rgba(${warm},${TH.gridGlow * g.lum})`);
      gl.addColorStop(1, `rgba(${warm},0)`);
      ctx.fillStyle = gl;
      ctx.fillRect(-rad, -rad, rad * 2, rad * 2);
      ctx.strokeStyle = `rgba(${warm},${TH.gridLine * g.lum})`;
      ctx.lineWidth = Math.max(px * 0.9, 0.01);
      ctx.beginPath();
      const nx = Math.floor(g.w / g.sp);
      const ny = Math.floor(g.h / g.sp);
      for (let i = 0; i <= nx; i++) {
        const x = -hw + i * g.sp;
        ctx.moveTo(x, -hh);
        ctx.lineTo(x, hh);
      }
      for (let j = 0; j <= ny; j++) {
        const y = -hh + j * g.sp;
        ctx.moveTo(-hw, y);
        ctx.lineTo(hw, y);
      }
      ctx.stroke();
      const d = Math.max(1.5 * px, 0.016);
      for (let i = 0; i <= nx; i++) {
        for (let j = 0; j <= ny; j++) {
          const hsh = Math.sin(i * 12.9898 + j * 78.233 + g.c.x * 3.1) * 43758.5453;
          const f = hsh - Math.floor(hsh);
          if (f < 0.48) continue;
          ctx.fillStyle = `rgba(${g.cool ? TH.dotCool : TH.dotWarm},${(0.1 + f * 0.62) * g.lum * TH.gridDot})`;
          ctx.fillRect(-hw + i * g.sp - d / 2, -hh + j * g.sp - d / 2, d, d);
        }
      }
      ctx.restore();
    }
    ctx.restore();

    // rivers and channels
    for (const rv of MAP.rivers) {
      ctx.beginPath();
      trace(ctx, rv.pts);
      ctx.lineWidth = rv.w + 0.1;
      ctx.strokeStyle = TH.coast;
      ctx.globalAlpha = 0.35;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = rv.w;
      ctx.strokeStyle = TH.bg;
      ctx.stroke();
    }
    if (NET.id === 'tcl') this.drawAirport(ctx, px);
    else this.drawRacecourse(ctx, px);
    this.drawDepot(ctx, px);
    if (NET.id === 'tcl') this.drawBridges(ctx, px);
    this.drawRails(ctx, cam);

    // ---- area labels (upright)
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const a of MAP.labels) {
      const p = toS(a.p);
      const fs = clamp(a.size * (0.8 + cam.z / 110), a.size * 0.9, a.size * 2.2);
      ctx.font = `500 ${fs}px ${FONT}`;
      ctx.fillStyle = a.water ? TH.areaWater : TH.areaLand;
      const chars = [...a.text];
      const sp = fs * 1.5;
      let x = p.x - ((chars.length - 1) * sp) / 2;
      for (const ch of chars) {
        ctx.fillText(ch, x, p.y);
        x += sp;
      }
    }
  }

  private drawAirport(ctx: CanvasRenderingContext2D, px: number) {
    const air = MAP.lands.find((l) => l.id === 'airport')!.pts;
    ctx.save();
    ctx.beginPath();
    trace(ctx, air, true);
    ctx.clip();
    ctx.fillStyle = TH.apron;
    ctx.fill();
    // taxiway lights (blue) parallel to each runway
    ctx.lineCap = 'butt';
    for (const [a, b] of RUNWAYS) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l = Math.hypot(dx, dy);
      const nx = -dy / l;
      const ny = dx / l;
      for (const o of [-0.26, 0.26]) {
        ctx.beginPath();
        ctx.moveTo(a.x + nx * o, a.y + ny * o);
        ctx.lineTo(b.x + nx * o, b.y + ny * o);
        ctx.setLineDash([0.012, 0.085]);
        ctx.lineWidth = Math.max(1.6 * px, 0.016);
        ctx.strokeStyle = TH.taxi;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // asphalt
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = 0.1;
      ctx.strokeStyle = TH.asphalt;
      ctx.stroke();
      // edge lights
      for (const o of [-0.05, 0.05]) {
        ctx.beginPath();
        ctx.moveTo(a.x + nx * o, a.y + ny * o);
        ctx.lineTo(b.x + nx * o, b.y + ny * o);
        ctx.lineWidth = Math.max(px, 0.01);
        ctx.strokeStyle = TH.rwEdge;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.setLineDash([0.07, 0.09]);
      ctx.lineWidth = Math.max(0.8 * px, 0.008);
      ctx.strokeStyle = TH.rwCentre;
      ctx.stroke();
      ctx.setLineDash([]);
      // thresholds
      const bar = (p: Pt, col: string) => {
        ctx.beginPath();
        ctx.moveTo(p.x - nx * 0.05, p.y - ny * 0.05);
        ctx.lineTo(p.x + nx * 0.05, p.y + ny * 0.05);
        ctx.lineWidth = Math.max(2 * px, 0.02);
        ctx.strokeStyle = col;
        ctx.stroke();
      };
      bar(a, 'rgba(70,255,150,0.9)');
      bar(b, 'rgba(255,80,90,0.9)');
    }
    ctx.restore();
    // approach lights reaching out over the sea
    for (const [a, b] of RUNWAYS) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l = Math.hypot(dx, dy);
      ctx.fillStyle = TH.approach;
      const d = Math.max(1.6 * px, 0.016);
      for (let i = 1; i <= 7; i++) {
        const o = i * 0.085;
        ctx.fillRect(a.x - (dx / l) * o - d / 2, a.y - (dy / l) * o - d / 2, d, d);
        ctx.fillRect(b.x + (dx / l) * o - d / 2, b.y + (dy / l) * o - d / 2, d, d);
      }
    }
    // terminal silhouettes
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    for (const pass of [0, 1, 2]) {
      for (const t of TERMINALS) {
        ctx.beginPath();
        trace(ctx, t.pts);
        if (pass === 0) {
          ctx.lineWidth = t.w + 0.14;
          ctx.strokeStyle = TH.termGlow;
        } else if (pass === 1) {
          ctx.lineWidth = t.w + Math.max(2.4 * px, 0.022);
          ctx.strokeStyle = TH.termEdge;
        } else {
          ctx.lineWidth = t.w;
          ctx.strokeStyle = TH.termFill;
        }
        ctx.lineCap = t.w > 0.2 ? 'butt' : 'round';
        ctx.stroke();
      }
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  /** Sha Tin Racecourse: the turf and all-weather ovals beside the loop line. */
  private drawRacecourse(ctx: CanvasRenderingContext2D, px: number) {
    const R = NET.racecourse;
    if (!R) return;
    ctx.save();
    ctx.translate(R.c.x, R.c.y);
    ctx.rotate(R.ang);
    const oval = (rx: number, ry: number) => {
      ctx.beginPath();
      const r = Math.min(rx, ry);
      ctx.moveTo(-rx + r, -ry);
      ctx.lineTo(rx - r, -ry);
      ctx.arc(rx - r, 0, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(-rx + r, ry);
      ctx.arc(-rx + r, 0, r, Math.PI / 2, (3 * Math.PI) / 2);
      ctx.closePath();
    };
    oval(R.rx, R.ry);
    ctx.fillStyle = TH.day ? 'rgba(120,176,110,0.5)' : 'rgba(60,150,110,0.16)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.6 * px, 0.03);
    ctx.strokeStyle = TH.day ? 'rgba(60,110,70,0.7)' : 'rgba(150,235,190,0.5)';
    ctx.stroke();
    oval(R.rx - 0.09, R.ry - 0.09);
    ctx.lineWidth = Math.max(px, 0.02);
    ctx.strokeStyle = TH.day ? 'rgba(170,140,90,0.8)' : 'rgba(255,214,150,0.35)';
    ctx.stroke();
    oval(R.rx - 0.2, R.ry - 0.2);
    ctx.fillStyle = TH.land;
    ctx.fill();
    ctx.restore();
  }

  private drawDepot(ctx: CanvasRenderingContext2D, px: number) {
    ctx.beginPath();
    trace(ctx, NET.shed, true);
    ctx.fillStyle = TH.shedFill;
    ctx.fill();
    ctx.lineWidth = Math.max(px, 0.01);
    ctx.strokeStyle = TH.shedEdge;
    ctx.setLineDash([0.06, 0.05]);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const tr of NET.yardTracks) {
      ctx.beginPath();
      trace(ctx, tr);
      ctx.lineWidth = Math.max(1.1 * px, 0.012);
      ctx.strokeStyle = TH.yard;
      ctx.stroke();
    }
  }

  private drawBridges(ctx: CanvasRenderingContext2D, px: number) {
    const M = NET.M;
    const c = NET.ch;
    const deck = (c0: number, c1: number, w: number) => {
      const a = M.at(c0);
      const b = M.at(c1);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = w + Math.max(2 * px, 0.02);
      ctx.strokeStyle = TH.deckEdge;
      ctx.stroke();
      ctx.lineWidth = w;
      ctx.strokeStyle = TH.deckFill;
      ctx.stroke();
      ctx.lineCap = 'round';
    };
    deck(c.TM1 - 0.4, c.KS2 + 0.25, 0.36);

    const gold = (w: number, a: number) => {
      ctx.lineWidth = w;
      ctx.strokeStyle = `rgba(${TH.cable},${a})`;
      ctx.stroke();
    };
    // ---- Tsing Ma: suspension cables folded flat either side of the deck
    {
      const a = M.at(c.TM1);
      const b = M.at(c.TM2);
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const tx = (b.x - a.x) / L;
      const ty = (b.y - a.y) / L;
      const nx = -ty;
      const ny = tx;
      const h = 0.4;
      const side = 0.38;
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(a.x - tx * side, a.y - ty * side);
        ctx.lineTo(a.x + nx * h * sgn, a.y + ny * h * sgn);
        for (let i = 1; i <= 24; i++) {
          const u = i / 24;
          const sag = 0.07 + (h - 0.07) * Math.pow(2 * u - 1, 2);
          ctx.lineTo(a.x + tx * L * u + nx * sag * sgn, a.y + ty * L * u + ny * sag * sgn);
        }
        ctx.lineTo(b.x + tx * side, b.y + ty * side);
        gold(Math.max(5 * px, 0.05), 0.12);
        gold(Math.max(1.5 * px, 0.016), 0.95);
        // hangers
        ctx.beginPath();
        for (let i = 1; i < 24; i++) {
          const u = i / 24;
          const sag = 0.07 + (h - 0.07) * Math.pow(2 * u - 1, 2);
          ctx.moveTo(a.x + tx * L * u + nx * 0.07 * sgn, a.y + ty * L * u + ny * 0.07 * sgn);
          ctx.lineTo(a.x + tx * L * u + nx * sag * sgn, a.y + ty * L * u + ny * sag * sgn);
        }
        gold(Math.max(0.7 * px, 0.007), 0.4);
      }
      for (const p of [a, b]) {
        ctx.beginPath();
        ctx.moveTo(p.x - nx * h, p.y - ny * h);
        ctx.lineTo(p.x + nx * h, p.y + ny * h);
        gold(Math.max(7 * px, 0.07), 0.14);
        gold(Math.max(2.6 * px, 0.028), 1);
      }
    }
    // ---- Kap Shui Mun: cable-stayed fans
    const stay = (a: Pt, b: Pt, towers: number[], h: number, alpha: number) => {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const tx = (b.x - a.x) / L;
      const ty = (b.y - a.y) / L;
      const nx = -ty;
      const ny = tx;
      for (const u of towers) {
        const p = { x: a.x + tx * L * u, y: a.y + ty * L * u };
        for (const sgn of [-1, 1]) {
          ctx.beginPath();
          for (let i = 1; i <= 5; i++) {
            for (const dir of [-1, 1]) {
              const d = dir * i * Math.min(0.075, (L * 0.42) / 5);
              ctx.moveTo(p.x + nx * h * sgn, p.y + ny * h * sgn);
              ctx.lineTo(p.x + tx * d, p.y + ty * d);
            }
          }
          gold(Math.max(0.8 * px, 0.008), 0.6 * alpha);
        }
        ctx.beginPath();
        ctx.moveTo(p.x - nx * h, p.y - ny * h);
        ctx.lineTo(p.x + nx * h, p.y + ny * h);
        gold(Math.max(6 * px, 0.06), 0.13 * alpha);
        gold(Math.max(2.2 * px, 0.024), alpha);
      }
    };
    stay(M.at(c.KS1), M.at(c.KS2), [0, 1], 0.27, 1);
    // road bridges (dim)
    for (const rb of ROAD_BRIDGES) {
      ctx.beginPath();
      ctx.moveTo(rb.a.x, rb.a.y);
      ctx.lineTo(rb.b.x, rb.b.y);
      ctx.lineWidth = Math.max(2 * px, 0.05);
      ctx.strokeStyle = TH.roadBridge;
      ctx.stroke();
      stay(rb.a, rb.b, rb.towers, 0.16, 0.45);
    }
  }

  private drawRails(ctx: CanvasRenderingContext2D, cam: Cam) {
    const px = 1 / cam.z;
    const ws = clamp(cam.z / 42, 0.85, 2.3);
    const order = (e: Edge) => (e.flyover ? 3 : e.kind === 'D' ? 0 : e.kind === 'X' ? 1 : 2);
    const edges = NET.edges.slice().sort((a, b) => order(a) - order(b));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // glow
    ctx.globalCompositeOperation = TH.blend;
    for (const e of edges) {
      const dim = e.kind === 'D' || e.kind === 'X';
      ctx.beginPath();
      trace(ctx, e.poly.pts);
      ctx.lineWidth = (dim ? 5 : 10) * ws * px;
      ctx.strokeStyle = `rgba(${TH.rail[e.kind]},${dim ? 0.05 : 0.1})`;
      ctx.stroke();
      ctx.lineWidth = (dim ? 2.6 : 4.6) * ws * px;
      ctx.strokeStyle = `rgba(${TH.rail[e.kind]},${dim ? 0.1 : 0.22})`;
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    // cores
    for (const e of edges) {
      const dim = e.kind === 'D' || e.kind === 'X';
      ctx.beginPath();
      trace(ctx, e.poly.pts);
      ctx.lineWidth = (dim ? 1.15 : 1.7) * ws * px;
      ctx.strokeStyle = `rgba(${TH.rail[e.kind]},${dim ? 0.72 : 1})`;
      ctx.stroke();
    }
    // Disneyland Resort Line: single track with a passing loop half-way
    if (NET.drl) {
      const L = NET.drl;
      const mid = (L.sun + L.dis) / 2;
      const side = (sg: number) => {
        const out: Pt[] = [];
        for (let c = mid - DRL_LOOP; c <= mid + DRL_LOOP + 1e-6; c += 0.03) {
          const w = Math.max(0, 1 - Math.abs(c - mid) / DRL_LOOP);
          out.push(L.poly.off(c, sg * DRL_GAUGE * w * w * (3 - 2 * w)));
        }
        return out;
      };
      const part = (c0: number, c1: number) => {
        const out: Pt[] = [];
        for (let c = c0; c < c1; c += 0.03) out.push(L.poly.at(c));
        out.push(L.poly.at(c1));
        return out;
      };
      const drlPath = () => {
        ctx.beginPath();
        trace(ctx, part(0, mid - DRL_LOOP));
        trace(ctx, part(mid + DRL_LOOP, L.poly.len));
        trace(ctx, side(1));
        trace(ctx, side(-1));
      };
    ctx.globalCompositeOperation = TH.blend;
    drlPath();
    ctx.lineWidth = 9 * ws * px;
    ctx.strokeStyle = `rgba(${TH.drl},0.1)`;
    ctx.stroke();
    ctx.lineWidth = 4.2 * ws * px;
    ctx.strokeStyle = `rgba(${TH.drl},0.22)`;
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 1.6 * ws * px;
    ctx.strokeStyle = `rgba(${TH.drl},1)`;
    ctx.stroke();
    }
    // buffer stops
    ctx.lineCap = 'butt';
    for (const e of NET.edges) {
      if (!e.term) continue;
      const end = e.name.endsWith('ap') ? e.to : e.from;
      const t = e.name.endsWith('ap') ? e.t1 : e.t0;
      ctx.beginPath();
      ctx.moveTo(end.x + t.y * U * 0.6, end.y - t.x * U * 0.6);
      ctx.lineTo(end.x - t.y * U * 0.6, end.y + t.x * U * 0.6);
      ctx.lineWidth = 2 * ws * px;
      ctx.strokeStyle = 'rgba(255,90,100,0.9)';
      ctx.stroke();
    }
    ctx.lineCap = 'round';
  }

  private ensureBase(ui: UI) {
    const m = 1.5;
    const bw = this.W * m;
    const bh = this.H * m;
    const sc = Math.min(this.dpr, 2);
    const cam = this.cam;
    const bc = this.baseCam;
    let need = !bc;
    if (bc) {
      const ratio = cam.z / bc.z;
      const p = this.w2s(bc.cx, bc.cy);
      const covered =
        p.x - (bw / 2) * ratio <= 0 && p.x + (bw / 2) * ratio >= this.W && p.y - (bh / 2) * ratio <= 0 && p.y + (bh / 2) * ratio >= this.H;
      const now = performance.now();
      if (bc.rot !== cam.rot) need = true;
      else if (!covered || ratio < 0.55 || ratio > 1.9) need = now - this.baseAt > 110;
      else if (!ui.interacting) {
        const off = Math.hypot(p.x - this.W / 2, p.y - this.H / 2);
        need = (Math.abs(ratio - 1) > 0.004 || off > Math.min(this.W, this.H) * 0.12) && now - this.baseAt > 90;
      }
    }
    if (!need) return;
    if (!this.base) this.base = document.createElement('canvas');
    const w = Math.round(bw * sc);
    const h = Math.round(bh * sc);
    if (this.base.width !== w || this.base.height !== h) {
      this.base.width = w;
      this.base.height = h;
    }
    const g = this.base.getContext('2d', { alpha: false })!;
    this.baseCam = { ...cam };
    this.baseAt = performance.now();
    this.drawBase(g, this.baseCam, bw, bh, sc);
  }

  // =============================================================== frame

  draw(sim: Sim, ui: UI) {
    const ctx = this.ctx;
    const cam = this.cam;
    const { W, H, dpr } = this;
    this.cos = Math.cos(cam.rot);
    this.sin = Math.sin(cam.rot);
    this.ensureBase(ui);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = TH.bg;
    ctx.fillRect(0, 0, W, H);
    if (this.base && this.baseCam) {
      const ratio = cam.z / this.baseCam.z;
      const p = this.w2s(this.baseCam.cx, this.baseCam.cy);
      const bw = W * 1.5 * ratio;
      const bh = H * 1.5 * ratio;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.base, p.x - bw / 2, p.y - bh / 2, bw, bh);
    }

    const t = ui.time;
    this.drawLive(sim, ui, t);
  }

  private poly(pts: Pt[]) {
    const ctx = this.ctx;
    let p = this.w2s(pts[0].x, pts[0].y);
    ctx.moveTo(p.x, p.y);
    for (let i = 1; i < pts.length; i++) {
      p = this.w2s(pts[i].x, pts[i].y);
      ctx.lineTo(p.x, p.y);
    }
  }

  private ring(x: number, y: number, r: number, frac: number, col: string, w = 2.5) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.lineWidth = w;
    ctx.strokeStyle = `rgba(${TH.ui},0.18)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(frac, 0, 1));
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  private badge(x: number, y: number, text: string, col: string, hot: boolean) {
    const ctx = this.ctx;
    ctx.font = `700 ${hot ? 12.5 : 11.5}px ${FONT}`;
    const w = ctx.measureText(text).width + 14;
    const h = hot ? 22 : 20;
    rr(ctx, x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fillStyle = hot ? col : TH.badgeBg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = col;
    ctx.stroke();
    ctx.fillStyle = hot ? TH.badgeHot : col;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  private drawLive(sim: Sim, ui: UI, t: number) {
    const ctx = this.ctx;
    const cam = this.cam;
    const z = cam.z;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // ---- closed track
    for (const e of NET.edges) {
      if (!e.closed) continue;
      ctx.beginPath();
      this.poly(e.poly.pts);
      ctx.lineWidth = clamp(z * 0.07, 3.4, 7);
      ctx.strokeStyle = 'rgba(6,14,28,0.9)';
      ctx.stroke();
      ctx.setLineDash([5, 6]);
      ctx.lineWidth = clamp(z * 0.035, 1.8, 3.4);
      ctx.strokeStyle = `rgba(255,77,94,${0.65 + 0.3 * pulse})`;
      ctx.stroke();
      ctx.setLineDash([]);
      const m = e.poly.at(e.len / 2);
      const p = this.w2s(m.x, m.y);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FF4D5E';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(p.x - 5, p.y - 1.5, 10, 3);
    }

    // ---- tower beacons
    if (NET.id === 'tcl') {
      const blink = Math.sin(t * 2.4) > 0.2 ? 1 : 0.25;
      const c = NET.ch;
      for (const ch of [c.TM1, c.TM2, c.KS1, c.KS2]) {
        const p0 = NET.M.at(ch);
        const tn = NET.M.tan(ch);
        const h = ch === c.TM1 || ch === c.TM2 ? 0.4 : 0.27;
        for (const sg of [-1, 1]) {
          const p = this.w2s(p0.x + tn.y * h * sg, p0.y - tn.x * h * sg);
          ctx.globalCompositeOperation = TH.blend;
          ctx.globalAlpha = 0.8 * blink;
          ctx.drawImage(this.glow.R, p.x - 7, p.y - 7, 14, 14);
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
      }
    }

    // ---- typhoon wind streaks over the Lantau Link
    if (sim.wind && NET.id === 'tcl') {
      const c = NET.ch;
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 46; i++) {
        const h1 = Math.sin(i * 91.7) * 43758.5453;
        const f1 = h1 - Math.floor(h1);
        const h2 = Math.sin(i * 37.3) * 24634.6345;
        const f2 = h2 - Math.floor(h2);
        const ch = c.c1b + (c.c2 - c.c1b) * f1;
        const ph = (t * (0.5 + f2 * 0.5) + f2 * 7) % 1;
        const base = NET.M.at(ch);
        const wx = base.x + (-1.5 + 3 * ph) * 0.9 + (f2 - 0.5) * 1.2;
        const wy = base.y + (-1.5 + 3 * ph) * 0.55 + (f1 - 0.5) * 0.4;
        const a = this.w2s(wx, wy);
        const b = this.w2s(wx + 0.34, wy + 0.2);
        const al = Math.sin(ph * Math.PI) * 0.5;
        const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        g.addColorStop(0, `rgba(${TH.wind},0)`);
        g.addColorStop(1, `rgba(${TH.wind},${al})`);
        ctx.strokeStyle = g;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    this.drawDepotLive(sim, ui, t);
    this.drawStations(sim, t, pulse);
    this.drawDRL(sim, t, pulse, ui);
    this.drawSignals(sim, t);
    for (const tr of sim.trains) this.drawTrain(sim, tr, t, pulse, ui);
    if (ui.info && !ui.drag) this.drawInfo(sim, ui.info.id);

    // ---- floating score ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of sim.fx) {
      const p = this.w2s(f.x, f.y);
      const k = f.t / 1.3;
      ctx.globalAlpha = clamp(1.6 - k * 1.6, 0, 1);
      ctx.font = `700 12px ${MONO}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(6,12,24,0.8)';
      ctx.strokeText(f.text, p.x, p.y - 18 - k * 22);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, p.x, p.y - 18 - k * 22);
    }
    ctx.globalAlpha = 1;

    if (ui.drag) {
      // quieten the map so the drop targets are the only bright things on screen
      ctx.fillStyle = TH.day ? 'rgba(236,243,248,0.4)' : 'rgba(3,8,18,0.36)';
      ctx.fillRect(0, 0, this.W, this.H);
      this.drawDrag(ui.drag, t, ui.top);
    }
    else if (sim.hint && !ui.demo) this.drawHint(sim, t);
    this.drawCompass();
  }

  private drawDepotLive(sim: Sim, ui: UI, t: number) {
    const ctx = this.ctx;
    const z = this.cam.z;
    if (ui.demo) return;
    const cw = clamp(z * 0.06, 4.2, 10);
    const cl = 0.105 * z;
    for (const d of sim.depot) {
      if (d.out) continue;
      const sl = sim.slotPos(d);
      const p = this.w2s(sl.x, sl.y);
      const ang = sl.a + this.cam.rot;
      const ready = d.readyAt <= sim.t && !sim.feat.depotLocked;
      const usable = ready;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      if (usable) {
        ctx.globalCompositeOperation = TH.blend;
        ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 2.2 + d.slot);
        ctx.drawImage(this.glow[d.line], -cl * 2.4, -cw * 2.2, cl * 4.8, cw * 4.4);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = ready ? 1 : 0.4;
      for (let k = -1; k <= 1; k++) {
        rr(ctx, k * (cl + 0.018 * z) - cl / 2, -cw / 2, cl, cw, cw * 0.32);
        ctx.fillStyle = LP[d.line].chip;
        ctx.fill();
        rr(ctx, k * (cl + 0.018 * z) - cl / 2 + cl * 0.14, -cw * 0.2, cl * 0.72, cw * 0.4, cw * 0.2);
        ctx.fillStyle = LP[d.line].chipInk;
        ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      if (d.readyAt > sim.t) this.ring(p.x, p.y, 9, 1 - (d.readyAt - sim.t) / 25, COL.warn, 2);
    }
    // draggable fleet chips (one per line) + depot name
    const chips = sim.depot.length > 0 || !!sim.feat.depotLocked;
    for (const line of ['A', 'T'] as const) {
      if (!chips) break;
      // one fleet: a single chip
      if (NET.info.oneFleet && line === 'A') continue;
      const ready = sim.depot.filter((d) => d.line === line && !d.out && d.readyAt <= sim.t).length;
      const usable = ready > 0 && !sim.feat.depotLocked;
      const p = this.w2s(NET.chip[line].x, NET.chip[line].y);
      const col = line === 'A' ? COL.A : COL.T;
      const w = 50;
      const h = 27;
      const an = this.w2s(NET.chipAnchor[line].x, NET.chipAnchor[line].y);
      ctx.beginPath();
      ctx.moveTo(an.x, an.y);
      ctx.lineTo(p.x, p.y);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = usableLine(line);
      ctx.stroke();
      ctx.setLineDash([]);
      if (usable) {
        ctx.globalCompositeOperation = TH.blend;
        ctx.globalAlpha = 0.5 + 0.2 * Math.sin(t * 2.6 + (line === 'A' ? 0 : 1.5));
        ctx.drawImage(this.glow[line], p.x - 44, p.y - 34, 88, 68);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = usable ? 1 : 0.42;
      rr(ctx, p.x - w / 2, p.y - h / 2, w, h, h / 2);
      ctx.fillStyle = 'rgba(9,17,31,0.9)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = col;
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        rr(ctx, p.x - 19 + k * 8.4, p.y - 3.6, 7.2, 7.2, 2.2);
        ctx.fillStyle = col;
        ctx.fill();
      }
      ctx.font = `800 12px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2f7ff';
      ctx.fillText(String(ready), p.x + 14.5, p.y + 0.5);
      ctx.globalAlpha = 1;
    }
    const lp = this.w2s(NET.depotLabel.x, NET.depotLabel.y);
    {
      // sit between the chips when they are stacked, beyond them when side by side
      const a = this.w2s(NET.chip.A.x, NET.chip.A.y);
      const b = this.w2s(NET.chip.T.x, NET.chip.T.y);
      const o = this.w2s(NET.depotPos.x, NET.depotPos.y);
      if (chips && (Math.abs(a.x - b.x) > Math.abs(a.y - b.y) || Math.abs(a.y - b.y) < 46)) {
        const dx = lp.x - o.x;
        const dy = lp.y - o.y;
        const dl = Math.hypot(dx, dy) || 1;
        lp.x += (dx / dl) * 28;
        lp.y += (dy / dl) * 28;
      }
    }
    ctx.font = `600 ${clamp(10 + z * 0.02, 10.5, 13)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = TH.halo;
    // the depot's name, with how many trains are out: each one costs money to run
    const dlabel = ui.demo ? NET.info.depotName : `${NET.info.depotName} · 綫上 ${sim.running} 列`;
    ctx.strokeText(dlabel, lp.x, lp.y);
    ctx.fillStyle = sim.feat.depotLocked ? TH.inkDim : TH.ink;
    ctx.fillText(dlabel, lp.x, lp.y);
  }

  private drawStations(sim: Sim, t: number, pulse: number) {
    const ctx = this.ctx;
    const z = this.cam.z;
    const pw = clamp(z * 0.09, 5.5, 12);
    const fs = clamp(10.5 + z * 0.02, 11, 15);
    for (const st of NET.stations) {
      const ext = st.offMax + 0.055;
      const a = this.w2s(st.x + st.nx * ext, st.y + st.ny * ext);
      const b = this.w2s(st.x - st.nx * ext, st.y - st.ny * ext);
      const c = this.w2s(st.x, st.y);
      const ov = sim.over[st.id];
      const anyOver = ov.A[0] || ov.A[1] || ov.T[0] || ov.T[1];
      if (anyOver) {
        ctx.globalCompositeOperation = TH.blend;
        ctx.globalAlpha = 0.5 + 0.5 * pulse;
        const r = 26 + pw * 2;
        ctx.drawImage(this.glow.R, c.x - r, c.y - r, r * 2, r * 2);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      // incoming crowd wave: rings closing in on the station
      for (const inc of sim.incoming) {
        if (inc.st !== st.id) continue;
        const k = clamp((inc.at - sim.t) / inc.lead, 0, 1);
        ctx.beginPath();
        ctx.arc(c.x, c.y, pw + 8 + 26 * k, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = -t * 20;
        ctx.strokeStyle = `rgba(${inc.line === 'A' ? TH.ringA : TH.ringT},${0.9 - k * 0.4})`;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      for (const [o0, o1] of st.bars) {
        const p0 = this.w2s(st.x + st.nx * o0, st.y + st.ny * o0);
        const p1 = this.w2s(st.x + st.nx * o1, st.y + st.ny * o1);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
      ctx.lineWidth = pw + 3.2;
      ctx.strokeStyle = 'rgba(6,14,26,0.92)';
      ctx.stroke();
      ctx.lineWidth = pw;
      ctx.strokeStyle = anyOver ? `rgb(255,${Math.round(150 + 90 * (1 - pulse))},${Math.round(160 + 80 * (1 - pulse))})` : '#f3f7ff';
      ctx.stroke();

      // label + crowd gauges
      const nx = (a.x - b.x) * st.side;
      const ny = (a.y - b.y) * st.side;
      const nl = Math.hypot(nx, ny) || 1;
      const ux = nx / nl;
      const uy = ny / nl;
      const end = st.side > 0 ? a : b;
      const lx = end.x + ux * (pw / 2 + 7);
      const ly = end.y + uy * (pw / 2 + 7);
      ctx.font = `600 ${fs}px ${FONT}`;
      const tw = ctx.measureText(st.name).width;
      // One row per line; in each row one cell per direction: an arrow pointing the way
      // those passengers want to travel, how many are waiting, and a fill gauge.
      const rows: { ln: 'A' | 'T'; dirs: (0 | 1)[] }[] = [];
      // a station that is shut (the Racecourse outside race days) shows its name only, dimmed
      const shut = sim.suspended.has(st.id) && NET.info.eventOnly.includes(st.id);
      for (const ln of ['A', 'T'] as const) {
        if (st.rate[ln] <= 0 || shut) continue;
        const dirs: (0 | 1)[] = [];
        if (st.up[ln] > 0) dirs.push(0);
        if (st.up[ln] < 1) dirs.push(1);
        rows.push({ ln, dirs });
      }
      const cellW = 33;
      const rowH = 14;
      const maxCells = rows.reduce((m, r) => Math.max(m, r.dirs.length), 1);
      const bw = Math.max(tw, maxCells * cellW - 4);
      const boxH = fs + 3 + rows.length * rowH;
      let x0: number;
      let y0: number;
      if (Math.abs(ux) > 0.55) {
        x0 = ux > 0 ? lx : lx - bw;
        y0 = ly - boxH / 2;
      } else {
        x0 = lx - bw / 2;
        y0 = uy > 0 ? ly : ly - boxH;
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = TH.halo;
      ctx.strokeText(st.name, x0, y0);
      ctx.fillStyle = shut ? TH.inkDim : anyOver ? TH.inkOver : TH.ink;
      ctx.fillText(st.name, x0, y0);
      // screen direction of travel away from Hong Kong at this station
      const wx = -st.ny;
      const wy = st.nx;
      const dnx = wx * this.cos - wy * this.sin;
      const dny = wx * this.sin + wy * this.cos;
      let by = y0 + fs + 3;
      for (const row of rows) {
        const cap = platCap(st, row.ln);
        row.dirs.forEach((d, k) => {
          const n = sim.crowd[st.id][row.ln][d];
          const f = n / cap;
          const tone = f > 1 ? `rgba(${TH.bad},${0.75 + 0.25 * pulse})` : f > 0.75 ? TH.warn : row.ln === 'A' ? TH.toneA : TH.toneT;
          const cx = x0 + k * cellW;
          const my = by + 5;
          // arrow
          const ax = d ? dnx : -dnx;
          const ay = d ? dny : -dny;
          ctx.beginPath();
          // a slim dart, so the heading is unmistakable at this size
          ctx.moveTo(cx + 4.5 + ax * 5, my + ay * 5);
          ctx.lineTo(cx + 4.5 - ax * 3.6 - ay * 2.9, my - ay * 3.6 + ax * 2.9);
          ctx.lineTo(cx + 4.5 - ax * 1.6, my - ay * 1.6);
          ctx.lineTo(cx + 4.5 - ax * 3.6 + ay * 2.9, my - ay * 3.6 - ax * 2.9);
          ctx.closePath();
          ctx.lineWidth = 2.4;
          ctx.strokeStyle = TH.halo;
          ctx.stroke();
          ctx.fillStyle = tone;
          ctx.fill();
          // count
          ctx.font = `700 9.5px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 2.6;
          const num = String(Math.round(n * PAX));
          ctx.strokeText(num, cx + 11.5, my + 0.5);
          ctx.fillText(num, cx + 11.5, my + 0.5);
          // gauge
          const gw = cellW - 4;
          rr(ctx, cx, by + 10.5, gw, 2.6, 1.3);
          ctx.fillStyle = TH.gaugeBg;
          ctx.fill();
          if (f > 0.03) {
            rr(ctx, cx, by + 10.5, Math.max(2.6, gw * clamp(f, 0, 1)), 2.6, 1.3);
            ctx.fillStyle = f > 1 ? `rgba(255,77,94,${0.7 + 0.3 * pulse})` : f > 0.75 ? COL.warn : row.ln === 'A' ? COL.A : COL.T;
            ctx.fill();
          }
        });
        by += rowH;
      }

      // platform screen door incident
      const p = sim.psd[st.id];
      if (p) {
        const ix = c.x - ux * (pw / 2 + 20);
        const iy = c.y - uy * (pw / 2 + 20);
        if (p.state === 'fault') {
          const r = 13 + 2.5 * pulse;
          ctx.globalCompositeOperation = TH.blend;
          ctx.drawImage(this.glow.Y, ix - r * 2.2, iy - r * 2.2, r * 4.4, r * 4.4);
          ctx.globalCompositeOperation = 'source-over';
          ctx.beginPath();
          ctx.arc(ix, iy, r, 0, Math.PI * 2);
          ctx.fillStyle = COL.warn;
          ctx.fill();
          ctx.fillStyle = '#1c1200';
          ctx.fillRect(ix - 5.5, iy - 5.5, 4.6, 11);
          ctx.fillRect(ix + 0.9, iy - 5.5, 4.6, 11);
        } else {
          ctx.beginPath();
          ctx.arc(ix, iy, 11, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(8,16,30,0.9)';
          ctx.fill();
          this.ring(ix, iy, 11, p.t / 9, COL.ok, 3);
        }
      }
    }
  }

  /** Disneyland Resort Line: its two platforms, waiting counts and the shuttle. */
  private drawDRL(sim: Sim, t: number, pulse: number, ui: UI) {
    const ctx = this.ctx;
    const z = this.cam.z;
    const L = NET.drl;
    if (!L) return;
    const D = sim.drl;
    const pw = clamp(z * 0.09, 5.5, 12);
    const fs = clamp(10.5 + z * 0.02, 11, 15);
    const bar = (c: number) => {
      const p = L.poly.at(c);
      const tn = L.poly.tan(c);
      const a = this.w2s(p.x + tn.y * 0.055, p.y - tn.x * 0.055);
      const b = this.w2s(p.x - tn.y * 0.055, p.y + tn.x * 0.055);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = pw + 3.2;
      ctx.strokeStyle = 'rgba(6,14,26,0.92)';
      ctx.stroke();
      ctx.lineWidth = pw;
      ctx.strokeStyle = '#f3f7ff';
      ctx.stroke();
      return { c: this.w2s(p.x, p.y), tn };
    };
    // one count: arrow along the direction of travel, number, gauge
    const count = (x: number, y: number, n: number, dir: 1 | -1, tn: Pt) => {
      const f = n / DRL_CAP;
      const tone = f > 1.5 ? `rgba(${TH.bad},${0.75 + 0.25 * pulse})` : TH.toneD;
      const ax = (tn.x * this.cos - tn.y * this.sin) * dir;
      const ay = (tn.x * this.sin + tn.y * this.cos) * dir;
      ctx.beginPath();
      ctx.moveTo(x + 4.5 + ax * 5, y + ay * 5);
      ctx.lineTo(x + 4.5 - ax * 3.6 - ay * 2.9, y - ay * 3.6 + ax * 2.9);
      ctx.lineTo(x + 4.5 - ax * 1.6, y - ay * 1.6);
      ctx.lineTo(x + 4.5 - ax * 3.6 + ay * 2.9, y - ay * 3.6 - ax * 2.9);
      ctx.closePath();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = TH.halo;
      ctx.stroke();
      ctx.fillStyle = tone;
      ctx.fill();
      ctx.font = `700 9.5px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 2.6;
      const num = String(Math.round(n * PAX));
      ctx.strokeText(num, x + 11.5, y + 0.5);
      ctx.fillText(num, x + 11.5, y + 0.5);
      rr(ctx, x, y + 5.5, 32, 2.6, 1.3);
      ctx.fillStyle = TH.gaugeBg;
      ctx.fill();
      if (f > 0.03) {
        rr(ctx, x, y + 5.5, Math.max(2.6, 32 * clamp(f, 0, 1)), 2.6, 1.3);
        ctx.fillStyle = `rgb(${TH.drl})`;
        ctx.fill();
      }
    };
    // Disneyland Resort station
    const dis = bar(L.dis);
    for (const inc of D.incoming) {
      const k = clamp((inc.at - sim.t) / inc.lead, 0, 1);
      ctx.beginPath();
      ctx.arc(dis.c.x, dis.c.y, pw + 8 + 26 * k, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.lineDashOffset = -t * 20;
      ctx.strokeStyle = `rgba(${TH.drl},${0.95 - k * 0.4})`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.font = `600 ${fs}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const nx = dis.tn.y * this.cos + dis.tn.x * this.sin;
    const lx = nx >= 0 ? dis.c.x + pw / 2 + 7 : dis.c.x - pw / 2 - 7 - Math.max(ctx.measureText(L.name).width, 34);
    const ly = dis.c.y - (fs + 14) / 2;
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = TH.halo;
    ctx.strokeText(L.name, lx, ly);
    ctx.fillStyle = TH.ink;
    ctx.fillText(L.name, lx, ly);
    if (!ui.demo) count(lx, ly + fs + 8, D.waitDis, -1, dis.tn);
    // Sunny Bay platform 3
    const sun = bar(L.sun);
    if (!ui.demo) {
      // towards the outside of the main line (away from the Tung Chung Line tracks)
      const st = NET.st('SUN');
      const sc = this.w2s(st.x, st.y);
      let ux = sun.c.x - sc.x;
      let uy = sun.c.y - sc.y;
      const ul = Math.hypot(ux, uy) || 1;
      ux /= ul;
      uy /= ul;
      const cx = sun.c.x + ux * (pw / 2 + 8) - (ux < -0.3 ? 34 : ux > 0.3 ? 0 : 17);
      const cy = sun.c.y + uy * (pw / 2 + 10);
      count(cx, cy, D.waitSun, 1, sun.tn);
    }
    // shuttle
    const cw = clamp(z * 0.064, 4.8, 11);
    const cl = 0.07 * z;
    ctx.globalCompositeOperation = TH.blend;
    ctx.globalAlpha = 0.55;
    const gs = Math.max(cw * 4, cl * 1.7);
    for (const S of D.units) {
      for (const car of S.cars) {
        const p = this.w2s(car.x, car.y);
        ctx.drawImage(this.glow.P, p.x - gs / 2, p.y - gs / 2, gs, gs);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    for (const S of D.units) for (const car of S.cars) {
      const p = this.w2s(car.x, car.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(car.a + this.cam.rot);
      rr(ctx, -cl / 2, -cw / 2, cl, cw, cw * 0.32);
      ctx.fillStyle = '#e25a9b';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(4,10,20,0.7)';
      ctx.stroke();
      rr(ctx, -cl / 2 + cl * 0.14, -cw * 0.19, cl * 0.72, cw * 0.38, cw * 0.19);
      ctx.globalAlpha = 0.3 + 0.7 * clamp(S.load / DRL_CAP, 0, 1);
      ctx.fillStyle = '#ffe3f0';
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  /** Details of the train the player tapped: who is on board, how full it is and how they feel. */
  private drawInfo(sim: Sim, id: number) {
    const tr = sim.trains.find((q) => q.id === id);
    if (!tr) return;
    const ctx = this.ctx;
    const npc = tr.mission === 'npc';
    const info = NET.info;
    const pct = Math.round((tr.load / tr.cap) * 100);
    const name = npc ? `${tr.code}（其他路綫，不能控制）` : `${info.line[tr.serve].tag || tr.code}　${info.line[tr.serve].name}`;
    const crowd = pct >= 95 ? '迫爆' : pct >= 80 ? '好迫' : pct >= 50 ? '幾多人' : pct > 0 ? '舒適' : '冇乘客';
    const feel = tr.alarm === 1 ? '有人按緊急掣，全車等緊'
      : tr.fault === 1 ? '列車故障，乘客不安'
      : tr.held > 25 ? `停咗 ${Math.round(tr.held)} 秒，乘客好悶`
      : tr.held > 8 ? `停咗 ${Math.round(tr.held)} 秒，乘客開始悶`
      : tr.mission === 'depot' ? '不載客回廠'
      : tr.mission === 'clear' ? '下一站全部落車'
      : tr.empty ? '空車行駛'
      : pct >= 95 ? '太迫，有人上唔到車'
      : '行車暢順';
    const lines = npc ? [name] : [name, `乘客 ${(Math.round(tr.load) * PAX).toLocaleString()}／${(tr.cap * PAX).toLocaleString()}（${pct}%）${crowd}`, feel];
    const p = this.w2s(tr.x, tr.y);
    if (p.x < -20 || p.x > this.W + 20 || p.y < 60 || p.y > this.H + 20) return; // scrolled out of view
    ctx.font = `700 12.5px ${FONT}`;
    let w = 0;
    lines.forEach((ln, i) => {
      ctx.font = `${i === 0 ? 700 : 500} ${i === 0 ? 12.5 : 11.5}px ${FONT}`;
      w = Math.max(w, ctx.measureText(ln).width);
    });
    w += 22;
    const h = 14 + lines.length * 16;
    let x = clamp(p.x - w / 2, 8, this.W - w - 8);
    let y = p.y - h - 26;
    if (y < 96) y = p.y + 26;
    rr(ctx, x, y, w, h, 10);
    ctx.fillStyle = TH.day ? 'rgba(255,255,255,0.96)' : 'rgba(8,16,30,0.92)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = pct >= 95 || tr.held > 25 || tr.alarm === 1 || tr.fault === 1 ? `rgba(${TH.bad},0.9)` : `rgba(${TH.ui},0.3)`;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    lines.forEach((ln, i) => {
      ctx.font = `${i === 0 ? 700 : 500} ${i === 0 ? 12.5 : 11.5}px ${FONT}`;
      ctx.fillStyle = i === 0 ? TH.ink : i === 2 && (tr.held > 8 || tr.alarm === 1 || tr.fault === 1) ? TH.warn : TH.day ? 'rgba(20,33,58,0.8)' : 'rgba(214,226,245,0.85)';
      ctx.fillText(ln, x + 11, y + 15 + i * 16);
    });
    // load bar under the first line of figures
    if (!npc) {
      const bw = w - 22;
      ctx.fillStyle = TH.gaugeBg;
      ctx.fillRect(x + 11, y + h - 5, bw, 2);
      ctx.fillStyle = pct >= 95 ? `rgb(${TH.bad})` : pct >= 80 ? TH.warn : TH.ink;
      ctx.fillRect(x + 11, y + h - 5, (bw * Math.min(100, pct)) / 100, 2);
    }
    // ring round the train it belongs to
    ctx.beginPath();
    ctx.arc(p.x, p.y, 17, 0, Math.PI * 2);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `rgba(${TH.ui},0.8)`;
    ctx.stroke();
  }

  private drawSignals(sim: Sim, t: number) {
    const ctx = this.ctx;
    const z = this.cam.z;
    const r = clamp(z * 0.055, 5, 8.5);
    for (const s of NET.signals) {
      if (!sim.sigOn(s)) continue;
      const p = this.w2s(s.x, s.y);
      const q = this.w2s(s.tx, s.ty);
      const dx = p.x - q.x;
      const dy = p.y - q.y;
      const dl = Math.hypot(dx, dy) || 1;
      const x = q.x + (dx / dl) * Math.max(dl, r + 9);
      const y = q.y + (dy / dl) * Math.max(dl, r + 9);
      ctx.beginPath();
      ctx.moveTo(q.x, q.y);
      ctx.lineTo(x, y);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = TH.mast;
      ctx.stroke();
      ctx.globalCompositeOperation = TH.blend;
      const gr = r * (3.4 + (s.red ? 0.6 * Math.sin(t * 6) : 0));
      ctx.drawImage(this.glow[s.red ? 'R' : 'G'], x - gr, y - gr, gr * 2, gr * 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath();
      ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0a1220';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(230,240,255,0.55)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = s.red ? COL.bad : COL.ok;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fill();
    }
    if (sim.feat.points) {
      for (const p of NET.points) {
        if (!sim.ptsOn(p)) continue;
        const e = p.opts[p.set];
        // free points (either route is fine): white for the main line, amber for the loop
        const col = p.free ? (p.set === 0 ? '#eaf4ff' : '#ffd166') : p.set === 0 ? COL.A : COL.T;
        ctx.beginPath();
        const n = Math.min(e.poly.pts.length, 14);
        this.poly(e.poly.pts.slice(0, n));
        ctx.lineWidth = clamp(z * 0.05, 3.5, 6);
        ctx.strokeStyle = col;
        ctx.stroke();
        const c = this.w2s(p.x, p.y);
        const nd = this.w2s(p.node.x, p.node.y);
        ctx.beginPath();
        ctx.moveTo(nd.x, nd.y);
        ctx.lineTo(c.x, c.y);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = TH.mast;
        ctx.stroke();
        const rr2 = 11 + 1.5 * Math.sin(t * 4);
        ctx.globalCompositeOperation = TH.blend;
        ctx.drawImage(this.glow[p.free ? (p.set === 0 ? 'W' : 'Y') : p.set === 0 ? 'A' : 'T'], c.x - 26, c.y - 26, 52, 52);
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.arc(c.x, c.y, rr2, 0, Math.PI * 2);
        ctx.fillStyle = '#0a1220';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = col;
        ctx.stroke();
        ctx.font = `700 9.5px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = col;
        ctx.fillText(p.names[p.set][0], c.x, c.y + 0.5);
      }
    }
  }

  private drawTrain(sim: Sim, tr: Train, t: number, pulse: number, ui: UI) {
    const ctx = this.ctx;
    const cam = this.cam;
    const z = cam.z;
    const cw = clamp(z * 0.064, 4.8, 11);
    const cl = 0.11 * z;
    // one fleet (Light Rail): a vehicle wears the colour of the route it is working
    const ln: Line = NET.info.oneFleet ? tr.serve : tr.line;
    const isA = ln === 'A';
    const npc = tr.mission === 'npc'; // another route's vehicle: grey, not ours to control
    const faulty = tr.fault === 1;
    const out = tr.mission === 'depot' || tr.state === 'parked' || npc;
    const key = faulty ? (pulse > 0.5 ? 'R' : 'Y') : npc ? 'D' : tr.empty ? (TH.day ? 'D' : 'W') : ln;
    const c = this.w2s(tr.x, tr.y);
    if (c.x < -80 || c.y < -80 || c.x > this.W + 80 || c.y > this.H + 80) return;

    // bloom
    ctx.globalCompositeOperation = TH.blend;
    ctx.globalAlpha = (out ? 0.3 : 0.62) * (TH.day ? 0.75 : 1);
    const gs = Math.max(cw * 4.2, cl * 1.7);
    for (let k = 0; k < tr.cars.length; k++) {
      const p = this.w2s(tr.cars[k].x, tr.cars[k].y);
      ctx.drawImage(this.glow[key], p.x - gs / 2, p.y - gs / 2, gs, gs);
    }
    // headlight beam
    const hp = this.w2s(tr.hx, tr.hy);
    const ha = tr.ha + cam.rot;
    const bl = clamp(z * 0.5, 16, 54);
    ctx.globalAlpha = tr.v > 0.01 ? 0.8 : 0.4;
    ctx.save();
    ctx.translate(hp.x, hp.y);
    ctx.rotate(ha);
    ctx.drawImage(this.beam, 0, -bl * 0.34, bl, bl * 0.68);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    const body = faulty ? (pulse > 0.5 ? '#d8303f' : '#c98a16') : out ? '#4a5a72' : tr.empty ? '#cfdcee' : LP[ln].body;
    const cross = !NET.info.oneFleet && tr.serve !== tr.line; // working the other line in an emergency: its colour shows on the roof
    const lite = faulty ? '#ffe9c2' : out ? '#93a3ba' : cross ? LP[tr.serve].cross
      : tr.empty ? LP[ln].bright : LP[ln].paleHex;
    const fill = tr.empty || cross ? 1 : 0.28 + 0.72 * clamp(tr.load / tr.cap, 0, 1);
    const inService = !faulty && !out && !tr.empty;
    const ratio = clamp(tr.load / tr.cap, 0, 1);
    const mix = (a: number[], b: number[], k: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
    const pale = cross ? LP[tr.serve].crossPale : LP[ln].pale;
    const loadCol = ratio < 0.5 ? mix(pale, [255, 214, 64], ratio / 0.5) : mix([255, 214, 64], [255, 62, 80], (ratio - 0.5) / 0.5);
    for (let k = tr.cars.length - 1; k >= 0; k--) {
      const car = tr.cars[k];
      const p = this.w2s(car.x, car.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(car.a + cam.rot);
      const nose = k === 0 ? cw * 0.5 : cw * 0.26;
      const tail = k === tr.cars.length - 1 ? cw * 0.5 : cw * 0.26;
      ctx.beginPath();
      ctx.moveTo(-cl / 2 + tail, -cw / 2);
      ctx.lineTo(cl / 2 - nose, -cw / 2);
      ctx.quadraticCurveTo(cl / 2, -cw / 2, cl / 2, -cw / 2 + nose);
      ctx.lineTo(cl / 2, cw / 2 - nose);
      ctx.quadraticCurveTo(cl / 2, cw / 2, cl / 2 - nose, cw / 2);
      ctx.lineTo(-cl / 2 + tail, cw / 2);
      ctx.quadraticCurveTo(-cl / 2, cw / 2, -cl / 2, cw / 2 - tail);
      ctx.lineTo(-cl / 2, -cw / 2 + tail);
      ctx.quadraticCurveTo(-cl / 2, -cw / 2, -cl / 2 + tail, -cw / 2);
      ctx.closePath();
      ctx.fillStyle = body;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(4,10,20,0.7)';
      ctx.stroke();
      // The middle of each car shows how full the train is: pale when there is room,
      // yellow as it fills, red when it is packed. The rim keeps the line's colour.
      rr(ctx, -cl / 2 + cl * 0.11, -cw * 0.27, cl * 0.78, cw * 0.54, cw * 0.24);
      if (NET.info.firstClass && k === 1 && !faulty && !out) {
        // East Rail: the first class car, with its gold band
        ctx.fillStyle = '#f4c95d';
        ctx.fill();
        rr(ctx, -cl / 2 + cl * 0.22, -cw * 0.14, cl * 0.56, cw * 0.28, cw * 0.14);
      }
      if (inService) {
        ctx.fillStyle = loadCol;
        ctx.fill();
      } else {
        ctx.globalAlpha = fill;
        ctx.fillStyle = lite;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (k === 0) {
        ctx.fillStyle = '#fffbe8';
        ctx.beginPath();
        ctx.arc(cl / 2 - 0.8, -cw * 0.26, Math.max(0.9, cw * 0.12), 0, Math.PI * 2);
        ctx.arc(cl / 2 - 0.8, cw * 0.26, Math.max(0.9, cw * 0.12), 0, Math.PI * 2);
        ctx.fill();
      }
      if (k === tr.cars.length - 1) {
        ctx.fillStyle = '#ff4656';
        ctx.beginPath();
        ctx.arc(-cl / 2 + 0.8, -cw * 0.26, Math.max(0.8, cw * 0.1), 0, Math.PI * 2);
        ctx.arc(-cl / 2 + 0.8, cw * 0.26, Math.max(0.8, cw * 0.1), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // headcode, set to the outside of the track
    const e = tr.route[tr.ri].e;
    const mid = tr.cars[1];
    const side = (e.off >= 0 ? 1 : -1) * (tr.route[tr.ri].d * e.sense);
    const na = mid.a + cam.rot - (Math.PI / 2) * side;
    const off = cw / 2 + 9.5;
    const mp = this.w2s(mid.x, mid.y);
    const hx = mp.x + Math.cos(na) * off;
    const hy = mp.y + Math.sin(na) * off;
    if (!ui.demo) {
      // say why a train is not calling at stations, so a non-stop run never looks like a mistake
      const tag = npc ? '' : tr.state === 'parked' ? ' 後備' : tr.mission === 'depot' ? ' 回廠' : tr.mission === 'clear' ? ' 清客'
        : tr.empty ? ' 空車' : cross ? ' 代行' : '';
      // Light Rail vehicles show the route number they are working
      const code = (npc ? tr.code : NET.info.line[tr.serve].tag || tr.code) + tag;
      ctx.font = `700 8.5px ${MONO}`;
      const w = ctx.measureText(code).width + 7;
      rr(ctx, hx - w / 2, hy - 6, w, 12, 6);
      ctx.fillStyle = tag ? 'rgba(236,243,252,0.94)' : 'rgba(6,13,26,0.78)';
      ctx.fill();
      ctx.fillStyle = tag ? '#10203a' : faulty ? '#ffb0b6' : npc ? '#aab6c8' : isA ? COL.Alite : COL.Tlite;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(code, hx, hy + 0.5);
    }

    // status
    const ix = mp.x - Math.cos(na) * (cw / 2 + 15);
    const iy = mp.y - Math.sin(na) * (cw / 2 + 15);
    if (tr.state === 'clearing') this.ring(c.x, c.y, Math.max(15, cl * 2.4), tr.clearT / 4.5, COL.warn, 3);
    else if (tr.state === 'cleared' || tr.state === 'parked') {
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(15, cl * 2.4) + 3 * pulse, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -t * 14;
      ctx.strokeStyle = `rgba(${TH.ui},0.9)`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (faulty && tr.mission !== 'clear') this.icon(ix, iy, 11 + 2 * pulse, COL.bad, '!', 'R');
    if (tr.alarm === 1) this.icon(ix, iy, 12 + 2.5 * pulse, COL.bad, '鈴', 'R');
    else if (tr.alarm === 2) {
      ctx.beginPath();
      ctx.arc(ix, iy, 10, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(8,16,30,0.9)';
      ctx.fill();
      this.ring(ix, iy, 10, 1 - tr.alarmT / 3, COL.ok, 3);
    } else if (tr.blockedT > 1.2 && !faulty) {
      ctx.font = `800 10px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(255,194,71,${0.6 + 0.4 * pulse})`;
      ctx.fillText('››', ix, iy);
    }
  }

  private icon(x: number, y: number, r: number, col: string, glyph: string, glow: string) {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = TH.blend;
    ctx.drawImage(this.glow[glow], x - r * 2.4, y - r * 2.4, r * 4.8, r * 4.8);
    ctx.globalCompositeOperation = 'source-over';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = glyph === '!' ? `800 ${r * 1.25}px ${MONO}` : `700 ${r * 1.05}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, x, y + 0.5);
  }

  private zoneColor(zn: Zone, line: Line): string {
    const c = this.zoneNight(zn, line);
    return TH.day ? DAY_ZONE[c] || c : c;
  }

  private zoneNight(zn: Zone, line: Line): string {
    switch (zn.kind) {
      case 'dispatch': return line === 'A' ? COL.Alite : COL.Tlite;
      case 'rescue': return '#eaf4ff';
      case 'clear': return COL.warn;
      case 'depot': return '#a9c4ff';
      case 'turnback': return COL.Tlite;
      case 'reverse': return '#9fe8ff';
      default: return '#d7c8ff';
    }
  }

  private routePath(route: Trav[]) {
    const ctx = this.ctx;
    ctx.beginPath();
    let first = true;
    for (const q of route) {
      const pts = q.e.poly.pts;
      for (let i = 0; i < pts.length; i += 2) {
        const p0 = pts[q.d > 0 ? i : pts.length - 1 - i];
        const p = this.w2s(p0.x, p0.y);
        if (first) {
          ctx.moveTo(p.x, p.y);
          first = false;
        } else ctx.lineTo(p.x, p.y);
      }
    }
  }

  /** True for a per-station, per-direction drop target (there are many: they open out one station at a time). */
  static stationZone(zn: Zone): boolean {
    return !!zn.st && zn.dir !== undefined;
  }

  /**
   * Screen position of a drop target. A station's two direction targets sit either side of
   * the track; they are pushed apart to a fixed distance so they never overlap when zoomed out.
   */
  zonePos(zn: Zone): Pt {
    const p = this.w2s(zn.x, zn.y);
    if (!Renderer.stationZone(zn)) return p;
    const st = NET.st(zn.st!);
    const c = this.w2s(st.x, st.y);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const l = Math.hypot(dx, dy);
    if (l < 1 || l >= 30) return p;
    return { x: c.x + (dx / l) * 30, y: c.y + (dy / l) * 30 };
  }

  private drawDrag(d: DragUI, t: number, top: number) {
    const ctx = this.ctx;
    // Stations: one quiet marker each. Only the station under the finger opens out into its
    // direction targets, so a long line does not turn into a wall of circles.
    const groups = new Map<string, Zone[]>();
    for (const zn of d.zones) {
      if (!Renderer.stationZone(zn)) continue;
      const g = groups.get(zn.st!);
      if (g) g.push(zn);
      else groups.set(zn.st!, [zn]);
    }
    for (const [id, g] of groups) {
      if (id === d.near) continue;
      const st = NET.st(id);
      const c = this.w2s(st.x, st.y);
      const urgent = g.some((q) => !q.minor);
      const col = this.zoneColor(g.find((q) => !q.minor) || g[0], d.line);
      if (urgent) {
        // a crowded platform that wants a train: a pulsing ring
        const r = 12 + 2.2 * Math.sin(t * 5 + st.x);
        ctx.globalCompositeOperation = TH.blend;
        ctx.globalAlpha = 0.55;
        ctx.drawImage(this.glow[TH.day ? 'D' : 'W'], c.x - r * 2, c.y - r * 2, r * 4, r * 4);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = col;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(c.x, c.y, urgent ? 4.6 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = TH.day ? 'rgba(255,255,255,0.9)' : 'rgba(6,14,28,0.9)';
      ctx.stroke();
    }
    for (const zn of d.zones) {
      const stz = Renderer.stationZone(zn);
      if (stz && zn.st !== d.near) continue;
      const p = this.zonePos(zn);
      const hot = zn === d.hot;
      const col = this.zoneColor(zn, d.line);
      const small = stz && !hot;
      const r = hot ? 26 : small ? 17 : 19 + 2 * Math.sin(t * 5 + zn.x);
      ctx.globalCompositeOperation = TH.blend;
      ctx.globalAlpha = hot ? 0.9 : 0.45;
      ctx.drawImage(this.glow[TH.day ? 'D' : 'W'], p.x - r * 2, p.y - r * 2, r * 4, r * 4);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = hot ? `rgba(${TH.ui},0.2)` : TH.day ? 'rgba(255,255,255,0.78)' : 'rgba(6,14,28,0.78)';
      ctx.fill();
      ctx.lineWidth = hot ? 3 : 2;
      ctx.setLineDash(hot || small ? [] : [5, 5]);
      ctx.lineDashOffset = -t * 18;
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.setLineDash([]);
      // an arrow in each station target shows which way the train will run from there
      if (stz) {
        const st = NET.st(zn.st!);
        const wx = -st.ny;
        const wy = st.nx;
        const sg = zn.dir ? 1 : -1;
        const ax = (wx * this.cos - wy * this.sin) * sg;
        const ay = (wx * this.sin + wy * this.cos) * sg;
        const k = hot ? 1.7 : 1.25;
        ctx.beginPath();
        ctx.moveTo(p.x + ax * 5.4 * k, p.y + ay * 5.4 * k);
        ctx.lineTo(p.x - ax * 3.8 * k - ay * 3.2 * k, p.y - ay * 3.8 * k + ax * 3.2 * k);
        ctx.lineTo(p.x - ax * 1.6 * k, p.y - ay * 1.6 * k);
        ctx.lineTo(p.x - ax * 3.8 * k + ay * 3.2 * k, p.y - ay * 3.8 * k - ax * 3.2 * k);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
      }
    }
    if (d.hot && d.hot.route) {
      this.routePath(d.hot.route);
      ctx.lineWidth = 7;
      ctx.strokeStyle = `rgba(${TH.ui},0.14)`;
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -t * 40;
      ctx.strokeStyle = `rgba(${TH.ui},0.95)`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // trajectory
    const tgt = d.hot ? this.zonePos(d.hot) : { x: d.px, y: d.py };
    const s = this.w2s(d.sx, d.sy);
    const dx = tgt.x - s.x;
    const dy = tgt.y - s.y;
    const dl = Math.hypot(dx, dy);
    if (dl > 6) {
      const cx = (s.x + tgt.x) / 2 - (dy / dl) * dl * 0.18;
      const cy = (s.y + tgt.y) / 2 + (dx / dl) * dl * 0.18;
      const col = d.line === 'A' ? TH.ringA : TH.ringT;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.quadraticCurveTo(cx, cy, tgt.x, tgt.y);
      ctx.globalCompositeOperation = TH.blend;
      ctx.lineWidth = 14;
      ctx.strokeStyle = `rgba(${col},0.1)`;
      ctx.stroke();
      ctx.lineWidth = 6;
      ctx.strokeStyle = `rgba(${col},0.28)`;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = `rgba(${col},0.95)`;
      ctx.stroke();
      ctx.lineWidth = 3.4;
      ctx.setLineDash([1, 22]);
      ctx.lineDashOffset = -t * 60;
      ctx.strokeStyle = `rgba(${TH.ui},0.95)`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.arc(s.x, s.y, 13 + 2 * Math.sin(t * 6), 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = `rgba(${TH.ui},0.85)`;
    ctx.stroke();
    if (!d.hot) {
      ctx.beginPath();
      ctx.arc(d.px, d.py, 17, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${TH.ui},0.12)`;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = `rgba(${TH.ui},0.7)`;
      ctx.stroke();
    }
    for (const zn of d.zones) {
      const hot = zn === d.hot;
      // station targets say what they do in the readout at the top; the few others carry a label
      if (Renderer.stationZone(zn) && !hot) continue;
      const p = this.zonePos(zn);
      this.badge(p.x, p.y - (hot ? 40 : 33), zn.label, this.zoneColor(zn, d.line), hot);
    }
    // What a drop here will do, spelled out where a finger never covers it.
    const msg = d.hot ? `${d.hot.st ? NET.st(d.hot.st).name + '　' : ''}${d.hot.label}` : '拖到車站或光圈上放手';
    ctx.font = `700 ${d.hot ? 16 : 13.5}px ${FONT}`;
    const mw = ctx.measureText(msg).width + 30;
    const mh = d.hot ? 36 : 30;
    const mx = this.W / 2 - mw / 2;
    rr(ctx, mx, top, mw, mh, mh / 2);
    ctx.fillStyle = d.hot ? this.zoneColor(d.hot, d.line) : 'rgba(8,16,30,0.86)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = d.hot ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.25)';
    ctx.stroke();
    ctx.fillStyle = d.hot ? (TH.day ? '#ffffff' : '#06101e') : '#eef4ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, this.W / 2, top + mh / 2 + 0.5);
  }

  private drawHint(sim: Sim, t: number) {
    const ctx = this.ctx;
    const h = sim.hint!;
    const to = this.w2s(h.to.x, h.to.y);
    if (h.kind === 'tap') {
      for (let i = 0; i < 2; i++) {
        const k = (t * 0.9 + i * 0.5) % 1;
        ctx.beginPath();
        ctx.arc(to.x, to.y, 10 + 24 * k, 0, Math.PI * 2);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = `rgba(${TH.ui},${0.85 * (1 - k)})`;
        ctx.stroke();
      }
      return;
    }
    const from = this.w2s(h.from!.x, h.from!.y);
    const k = (t * 0.42) % 1;
    const e = k < 0.75 ? k / 0.75 : 1;
    const ease = e * e * (3 - 2 * e);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dl = Math.hypot(dx, dy) || 1;
    const cx = (from.x + to.x) / 2 - (dy / dl) * dl * 0.18;
    const cy = (from.y + to.y) / 2 + (dx / dl) * dl * 0.18;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(cx, cy, to.x, to.y);
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 7]);
    ctx.strokeStyle = `rgba(${TH.ui},0.5)`;
    ctx.stroke();
    ctx.setLineDash([]);
    const u = 1 - ease;
    const x = u * u * from.x + 2 * u * ease * cx + ease * ease * to.x;
    const y = u * u * from.y + 2 * u * ease * cy + ease * ease * to.y;
    const al = k > 0.85 ? (1 - k) / 0.15 : Math.min(1, k / 0.08);
    ctx.globalAlpha = al;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${TH.ui},0.22)`;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = `rgba(${TH.ui},0.95)`;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${TH.ui})`;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(to.x, to.y, 20, 0, Math.PI * 2);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = `rgba(${TH.ui},0.6)`;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawCompass() {
    const ctx = this.ctx;
    const x = 26;
    const y = this.H - 30;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10,18,32,0.5)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.stroke();
    ctx.rotate(this.cam.rot);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(4, 2);
    ctx.lineTo(0, 0);
    ctx.lineTo(-4, 2);
    ctx.closePath();
    ctx.fillStyle = '#ff5a6a';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.lineTo(4, 2);
    ctx.lineTo(0, 0);
    ctx.lineTo(-4, 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(220,232,250,0.5)';
    ctx.fill();
    ctx.restore();
  }
}

export type { DepotTrain };
