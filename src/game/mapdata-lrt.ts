// Base map for the Light Rail in Tuen Mun (routes 614P and 615P). Schematic: stops are placed
// from memory of the town's layout, and the whole area is drawn magnified.

import { Pt, chaikin, spline } from './geom';
import { MapDef, Hill, Grid, magnified } from './mapdata';

export const LRT_K = 3.2;
export const lrtP = magnified(113.972, 22.392, LRT_K);

type LL = [number, number];
const hill = (lon: number, lat: number, r: number, rings: number, seed: number, ax = 1): Hill => ({
  c: lrtP(lon, lat), r: r * LRT_K, rings, seed, ax,
});
const grid = (lon: number, lat: number, w: number, h: number, ang: number, lum: number, cool = false): Grid => ({
  c: lrtP(lon, lat), w: w * LRT_K, h: h * LRT_K, ang: (ang * Math.PI) / 180, sp: 0.055 * LRT_K, lum, cool,
});

const LAND: LL[] = [
  [113.9, 22.45], [114.04, 22.45], [114.04, 22.358],
  // Castle Peak Bay, Sam Shing, the typhoon shelter and the river mouth
  [114.0, 22.3648], [113.99, 22.3678], [113.9835, 22.3708], [113.9798, 22.3742], [113.9768, 22.3762],
  // waterfront west to the ferry pier and Butterfly Beach
  [113.9722, 22.3736], [113.968, 22.3714], [113.9642, 22.3697], [113.958, 22.3702], [113.95, 22.3716],
  [113.94, 22.366], [113.9, 22.36],
];

export const LRT_MAP: MapDef = {
  proj: lrtP,
  lands: [{ id: 'mainland', pts: chaikin(LAND.map(([lo, la]) => lrtP(lo, la)), 2) }],
  hills: [
    hill(113.9505, 22.3895, 1.1, 5, 1.4), // Castle Peak
    hill(113.9955, 22.3925, 0.9, 4, 2.9), // Kau Keng Shan
    hill(114.012, 22.412, 1.3, 5, 0.8), // Tai Lam
    hill(113.9445, 22.416, 1.0, 4, 4.1), // Yuen Tau Shan
  ],
  grids: [
    grid(113.9608, 22.3762, 0.45, 0.6, 4, 0.8), // Butterfly
    grid(113.9688, 22.3728, 0.5, 0.22, 24, 0.7), // Wu King – Siu Hei
    grid(113.9732, 22.3832, 0.4, 0.55, 8, 0.8), // Yau Oi – On Ting
    grid(113.9752, 22.3902, 0.5, 0.6, 12, 1), // Tuen Mun town centre
    grid(113.9798, 22.3972, 0.4, 0.55, 8, 0.8), // San Hui
    grid(113.9705, 22.401, 0.5, 0.6, 0, 0.7), // Tai Hing
    grid(113.9668, 22.3972, 0.4, 0.5, -6, 0.75), // Shan King
    grid(113.9622, 22.4052, 0.4, 0.55, 10, 0.8), // Leung King
    grid(113.9682, 22.4102, 0.6, 0.3, 24, 0.75), // Tin King – Kin Sang
    grid(113.9802, 22.4128, 0.45, 0.35, -10, 0.8), // Siu Hong
    grid(113.9805, 22.3778, 0.4, 0.3, -30, 0.6), // Sam Shing
    grid(113.9588, 22.3828, 0.45, 0.6, 6, 0.45, true), // depot and river trade terminal
  ],
  labels: [
    { p: lrtP(113.9712, 22.3958), text: '屯門', size: 13 },
    { p: lrtP(113.9502, 22.3955), text: '青山', size: 10 },
    { p: lrtP(113.9865, 22.3652), text: '青山灣', size: 9, water: true },
  ],
  pools: [[113.975, 22.364, 12], [113.94, 22.36, 9]],
  rivers: [
    {
      // Tuen Mun River
      pts: spline(
        ([[113.9772, 22.413], [113.9766, 22.404], [113.9752, 22.397], [113.9735, 22.391], [113.973, 22.386],
          [113.9745, 22.3815], [113.9762, 22.3783], [113.9768, 22.3764]] as LL[]).map(([lo, la]) => lrtP(lo, la)),
        0.08,
      ).pts,
      w: 0.2,
    },
  ],
};
