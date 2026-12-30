// Base map for the Tseung Kwan O Line: eastern Victoria Harbour, Lei Yue Mun and Junk Bay.
// The line is only about nine kilometres long, so the whole area is drawn magnified.

import { Pt, chaikin } from './geom';
import { MapDef, Hill, Grid, magnified } from './mapdata';

/** How much larger than life this map is drawn. */
export const TKL_K = 2.6;
export const tklP = magnified(114.235, 22.3, TKL_K);

type LL = [number, number];
const land = (a: LL[], smooth = 2): Pt[] => chaikin(a.map(([lo, la]) => tklP(lo, la)), smooth);
const blob = (lon: number, lat: number, rx: number, ry: number, seed: number): Pt[] => {
  const c = tklP(lon, lat);
  const out: Pt[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const w = 1 + 0.18 * Math.sin(3 * a + seed) + 0.1 * Math.sin(5 * a + seed * 1.7);
    out.push({ x: c.x + Math.cos(a) * rx * TKL_K * w, y: c.y + Math.sin(a) * ry * TKL_K * w });
  }
  return chaikin(out, 2);
};
// sizes below are real kilometres
const hill = (lon: number, lat: number, r: number, rings: number, seed: number, ax = 1): Hill => ({
  c: tklP(lon, lat), r: r * TKL_K, rings, seed, ax,
});
const grid = (lon: number, lat: number, w: number, h: number, ang: number, lum: number, cool = false): Grid => ({
  c: tklP(lon, lat), w: w * TKL_K, h: h * TKL_K, ang: (ang * Math.PI) / 180, sp: 0.068 * TKL_K, lum, cool,
});

const MAINLAND: LL[] = [
  [114.13, 22.37], [114.34, 22.37], [114.34, 22.262],
  // Clear Water Bay peninsula, Fat Tong Chau, east shore of Junk Bay
  [114.3, 22.262], [114.288, 22.268], [114.279, 22.272], [114.275, 22.2745], [114.2725, 22.28], [114.2695, 22.287],
  [114.2665, 22.293], [114.2655, 22.2985], [114.2625, 22.3015],
  // Tseung Kwan O waterfront, Tiu Keng Leng, Devil's Peak, Lei Yue Mun
  [114.258, 22.3035], [114.2515, 22.3015], [114.2475, 22.2975], [114.2445, 22.2905], [114.2405, 22.2845],
  // Yau Tong, Cha Kwo Ling, Kwun Tong, Kai Tak
  [114.2375, 22.289], [114.2345, 22.2935], [114.232, 22.2985], [114.2265, 22.3045], [114.2215, 22.3095],
  [114.2135, 22.3125], [114.2075, 22.3075], [114.2005, 22.3145], [114.1935, 22.312], [114.1915, 22.3035],
  [114.1865, 22.2985], [114.18, 22.2965], [114.13, 22.297],
];

const HK_ISLAND: LL[] = [
  [114.13, 22.2885], [114.166, 22.2845], [114.1795, 22.2852], [114.186, 22.2838], [114.192, 22.2885],
  [114.1975, 22.2938], [114.205, 22.2932], [114.214, 22.2905], [114.222, 22.2865], [114.2305, 22.2825],
  [114.238, 22.2745], [114.246, 22.268], [114.252, 22.258], [114.262, 22.245], [114.262, 22.21], [114.13, 22.21],
];

export const TKL_MAP: MapDef = {
  proj: tklP,
  lands: [
    { id: 'mainland', pts: land(MAINLAND) },
    { id: 'hki', pts: land(HK_ISLAND) },
    { id: 'tunglung', pts: blob(114.291, 22.251, 0.75, 0.9, 2.4) },
    { id: 'junkisland', pts: blob(114.262, 22.2795, 0.16, 0.12, 1.1) },
  ],
  hills: [
    hill(114.243, 22.2915, 0.55, 4, 1.3), // Devil's Peak
    hill(114.2435, 22.313, 0.8, 4, 2.6), // Black Hill
    hill(114.278, 22.3265, 0.95, 5, 0.6), // Razor Hill
    hill(114.289, 22.292, 1.0, 5, 3.4), // High Junk Peak
    hill(114.222, 22.341, 1.2, 4, 4.4), // Kowloon Peak
    hill(114.2125, 22.27, 1.1, 5, 2.3), // Mount Parker
    hill(114.196, 22.2795, 0.6, 3, 5.1), // Braemar Hill
    hill(114.249, 22.2475, 0.6, 3, 1.9), // Pottinger Peak
    hill(114.263, 22.337, 0.7, 3, 3.9), // Tai Sheung Tok
  ],
  grids: [
    grid(114.198, 22.2905, 1.3, 0.36, -5, 1), // North Point
    grid(114.2155, 22.2868, 0.95, 0.36, -22, 0.9), // Quarry Bay – Tai Koo
    grid(114.2265, 22.2812, 0.7, 0.35, -32, 0.8), // Shau Kei Wan
    grid(114.2395, 22.2662, 0.8, 0.65, -30, 0.75), // Chai Wan
    grid(114.2235, 22.3145, 1.3, 0.95, -38, 0.85), // Kwun Tong
    grid(114.2045, 22.3255, 1.2, 1.0, 10, 0.7), // Kowloon Bay
    grid(114.2385, 22.2965, 0.5, 0.6, 12, 0.7), // Yau Tong
    grid(114.2528, 22.3068, 0.5, 0.42, 18, 0.75), // Tiu Keng Leng
    grid(114.2605, 22.3098, 0.85, 0.6, 18, 0.9), // Tseung Kwan O town centre
    grid(114.267, 22.3168, 0.6, 0.55, 0, 0.75), // Hang Hau
    grid(114.256, 22.3248, 0.8, 0.55, -25, 0.8), // Po Lam
    grid(114.2748, 22.283, 0.45, 0.9, -10, 0.5, true), // Tseung Kwan O Industrial Estate
  ],
  labels: [
    { p: tklP(114.2115, 22.2995), text: '維多利亞港', size: 9, water: true },
    { p: tklP(114.2575, 22.2915), text: '將軍澳灣', size: 9, water: true },
    { p: tklP(114.2395, 22.2795), text: '鯉魚門', size: 8, water: true },
    { p: tklP(114.215, 22.262), text: '香港島', size: 12 },
    { p: tklP(114.2085, 22.337), text: '九龍', size: 12 },
    { p: tklP(114.298, 22.2835), text: '清水灣', size: 10 },
  ],
  pools: [[114.218, 22.2965, 14], [114.257, 22.288, 12], [114.3, 22.245, 14]],
  rivers: [],
};
