// A simple competent player used to calibrate star thresholds.
import { Sim } from '../src/game/sim';
import { NET } from '../src/game/network';

const lastRescue: Record<string, number> = {};
let lastDispatch = -99;
let lastSim: Sim | null = null;
let tb = 0;
const decided = new Set<number>();
const waved = new Set<string>();

export function bot(s: Sim) {
  if (lastSim !== s) {
    lastSim = s;
    lastDispatch = -99;
    tb = 0;
    waved.clear();
    for (const k in lastRescue) delete lastRescue[k];
  }
  for (const t of s.tapTargets()) if (t.kind === 'alarm' || t.kind === 'psd') t.exec();

  // manual points: set for the next approaching train
  if (s.feat.points) {
    for (const p of NET.points) {
      let best: { d: number; line: string } | null = null;
      for (const tr of s.trains) {
        if (tr.ptsDone.has(p.id)) continue;
        let d = -tr.hs;
        for (let j = tr.ri; j < tr.route.length && j < tr.ri + 4; j++) {
          const q = tr.route[j];
          d += q.e.len;
          if (q.d > 0 && q.e.to === p.node) {
            if (!best || d < best.d) best = { d, line: tr.serve };
            break;
          }
        }
      }
      if (!best) continue;
      if (p.free) {
        // via Fo Tan or via the Racecourse: whichever platform is the more crowded
        const fot = Math.max(s.pressureDir('FOT', 'T', 0), s.pressureDir('FOT', 'T', 1));
        const rac = Math.max(s.pressureDir('RAC', 'T', 0), s.pressureDir('RAC', 'T', 1));
        p.set = rac > fot ? 1 : 0;
      } else p.set = best.line === 'A' ? 0 : 1;
    }
  }

  // signals: hold TCL while an express is close behind
  if (s.feat.signals && !s.wind) {
    const near = (names: string[], tail: number) =>
      s.trains.some((t) => {
        if (t.line !== 'A' || t.mission !== 'service') return false;
        const e = t.route[t.ri].e;
        const base = e.name.replace(/[a-z]+$/, '');
        return (names.includes(e.name) || names.includes(base)) && (e.len - t.hs < tail || e.station != null);
      });
    for (const sg of NET.signals) {
      if (!s.sigOn(sg)) continue;
      if (sg.id === 'TSY_T') sg.red = near(['AD_TSY', 'AD1'], 5.5);
      if (sg.id === 'J_T') sg.red = near(['BU2', 'BU_AIR'], 9) || near(['BU0'], 0.8);
    }
  }

  // announced crowd waves: send a passing train back to meet them (level 2)
  if (s.level.id === 'l2') {
    for (const inc of s.incoming) {
      const key = inc.st + inc.at.toFixed(1);
      // time it so the empty train reaches the platform as the crowd does
      if (waved.has(key) || inc.at - s.t > 12) continue;
      // pick the train that has least far to come back
      const target = NET.st(inc.st);
      let best: { d: number; exec: () => void } | null = null;
      for (const tr of s.trains) {
        const z = s.trainZones(tr).find((q) => q.kind === 'reverse' && q.st === inc.st && q.dir === inc.dir);
        if (!z) continue;
        const d = Math.hypot(tr.x - target.x, tr.y - target.y);
        if (!best || d < best.d) best = { d, exec: z.exec };
      }
      if (best && best.d < 5) {
        best.exec();
        waved.add(key);
      }
    }
  }

  for (const tr of s.trains) {
    if (tr.state === 'parked') continue;
    const z = s.trainZones(tr);
    const clear = z.find((q) => q.kind === 'clear');
    if (clear) clear.exec();
    const dep = z.find((q) => q.kind === 'depot' && q.label === '直飛回廠');
    if (dep) dep.exec();
    const single = z.find((q) => q.kind === 'single');
    if (single && tr.v < 0.01) single.exec();
    const turn = z.find((q) => q.kind === 'turnback');
    if (turn && tr.mission === 'service') {
      const e = tr.route[tr.ri].e;
      const shutTurn = z.find((q) => q.kind === 'turnback' && (!NET.info.shutSiding || q.label === NET.info.sidings[NET.info.shutSiding].label));
      if (s.bridgeShut && e.sense * tr.route[tr.ri].d * NET.info.shutDir > 0) {
        if (shutTurn && !tr.shortWork) shutTurn.exec();
      }
      else if (s.wind && tr.line === 'T' && e.name === 'TD10') {
        if (!decided.has(tr.id)) {
          decided.add(tr.id);
          if (tb++ % 3 !== 2) turn.exec();
        }
      } else if (e.name.startsWith('HOK')) decided.delete(tr.id);
    }
  }

  // one fleet, two outer ends: send a train to the other end when that one is the more crowded
  if (NET.info.reroute && s.feat.control !== false) {
    for (const tr of s.trains) {
      if (tr.mission !== 'service' || tr.route[tr.ri].e.sense * tr.route[tr.ri].d < 0) continue;
      const z = s.trainZones(tr).find((q) => q.kind === 'reroute');
      if (!z) continue;
      const other = tr.serve === 'A' ? 'T' : 'A';
      const own = NET.info.ends(tr.serve, 1)[0];
      const far = NET.info.ends(other, 1)[0];
      const need = s.pressureDir(far, other, 0) - s.pressureDir(own, tr.serve, 0);
      if (need > 0.5 && s.t - (lastRescue['re' + far] || -99) > 16) {
        lastRescue['re' + far] = s.t;
        z.exec();
      }
    }
  }

  // too many vehicles out for the demand: take the emptiest one off (Light Rail)
  const dayMode = s.level.special === 'day';
  const inService = s.trains.filter((t) => t.mission === 'service' && t.state !== 'parked').length;
  // all day: keep a small fleet when nothing is waiting anywhere, and nearly none after midnight
  const full = NET.id === 'eal' ? 14 : NET.id === 'lrt' ? 15 : NET.id === 'tkl' ? 8 : 12;
  const floor = dayMode ? Math.max(3, Math.round(full * Math.max(0.35, Math.min(1, s.tod().vol)))) : 12;
  if ((NET.info.oneFleet || dayMode) && s.feat.withdraw !== false && inService > floor && s.t - (lastRescue.off || -99) > (dayMode ? 7 : 10)) {
    const quiet = !NET.stations.some((st) => (['A', 'T'] as const).some((ln) => st.rate[ln] > 0 && s.pressure(st.id, ln).p > (dayMode ? 0.45 : 0.6)));
    if (quiet) {
      const c = s.trains
        .filter((t) => t.mission === 'service' && !t.fault && !t.alarm)
        .sort((a, b) => a.load - b.load)[0];
      const z = c ? s.trainZones(c).find((q) => q.kind === 'depot' && q.label === '清客回廠') : null;
      if (z) {
        lastRescue.off = s.t;
        z.exec();
      }
    }
  }

  // depot
  for (const d of s.depot.slice()) {
    const z = s.depotZones(d);
    if (!z.length) continue;
    const rescue = z
      .filter((q) => q.kind === 'rescue' && !q.minor && !!s.feat.rescue)
      .map((q) => ({ q, st: NET.st(q.st!) }))
      // keep relief trains for the stations the level is about
      .filter(({ st }) => !Array.isArray(s.feat.rescue) || s.feat.rescue.includes(st.id))
      .filter(({ st }) => {
        return true;
      })
      .filter(({ q, st }) => {
        return s.pressureDir(st.id, d.line, q.dir!) > 0.75 && s.t - (lastRescue[st.id + d.line] || -99) > 7;
      })
      .sort((a, b) => s.pressureDir(b.st.id, d.line, b.q.dir!) - s.pressureDir(a.st.id, d.line, a.q.dir!))[0];
    if (rescue) {
      lastRescue[rescue.st.id + d.line] = s.t;
      rescue.q.exec();
      continue;
    }
    const disp = z.filter((q) => q.kind === 'dispatch');
    if (disp.length && s.feat.dispatch && s.t - lastDispatch > 9) {
      const run = s.trains.filter((t) => (NET.info.oneFleet || t.line === d.line) && t.mission === 'service').length;
      const want = NET.id === 'eal' ? (d.line === 'A' ? 5 : 9) : NET.id === 'tkl' ? (d.line === 'A' ? 2 : 6) : NET.id === 'lrt' ? 9 : d.line === 'A' ? 5 : 7;
      // only when that line's platforms are actually filling up: every train out costs money
      const need = NET.stations.some((st) => NET.info.line[d.line].order.includes(st.id) && s.pressure(st.id, d.line).p > 0.3);
      // all day: the whole fleet is there to be used when platforms fill up
      const room = dayMode ? inService < full : run < want;
      if (room && (need || run < 2)) {
        lastDispatch = s.t;
        disp[Math.floor(s.t / 9) % 2].exec();
      }
    }
  }
}
