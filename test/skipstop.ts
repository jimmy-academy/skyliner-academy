// Detects in-service trains that run through a station they should have called at.
import { LEVELS } from '../src/game/levels';
import { Sim, Train } from '../src/game/sim';
import { bot } from './bot';

for (const lv of LEVELS) {
  const s = new Sim(lv);
  // per train: the platform edge it is on and whether it has dwelt there
  const on = new Map<number, { name: string; st: string; dwelt: boolean; ok: boolean; t: number }>();
  const bad: string[] = [];
  let acc = 0;
  let orders = 0;
  let next = 20;
  const due = (tr: Train) => {
    const e = tr.route[tr.ri].e;
    if (!e.station) return false;
    const psd = s.psd[e.station.id];
    return tr.mission === 'service' && !tr.empty && e.station.stop[tr.serve] && !(psd && psd.state === 'repair') && tr.served !== e;
  };
  while (!s.done) {
    s.step(0.05);
    acc += 0.05;
    if (acc >= 0.5) {
      acc = 0;
      bot(s);
    }
    // also exercise the player's drag-back order now and then
    if (s.t >= next) {
      next = s.t + 25;
      const c = s.trains.map((t) => s.trainZones(t).filter((q) => q.kind === 'reverse')).filter((z) => z.length);
      if (c.length) {
        const z = c[Math.floor(s.rand() * c.length)];
        z[Math.floor(s.rand() * z.length)].exec();
        orders++;
      }
    }
    for (const tr of s.trains) {
      const e = tr.route[tr.ri].e;
      const cur = on.get(tr.id);
      if (cur && cur.name !== e.name) {
        if (cur.ok && !cur.dwelt) bad.push(`${tr.code}(${tr.line}/${tr.serve}) ran through ${cur.st} at t=${cur.t.toFixed(0)} mission=${tr.mission}`);
        on.delete(tr.id);
      }
      if (e.station) {
        let rec = on.get(tr.id);
        if (!rec) {
          rec = { name: e.name, st: e.station.id, dwelt: false, ok: due(tr), t: s.t };
          on.set(tr.id, rec);
        }
        if (tr.state === 'dwell' || tr.state === 'clearing') rec.dwelt = true;
        // an order given while in the platform changes what is expected
        if (tr.mission !== 'service' || tr.empty) rec.ok = false;
      }
    }
    s.sfx.length = 0;
    s.fx.length = 0;
  }
  console.log(`${lv.id.padEnd(6)} drag-backs=${orders} skipped stops=${bad.length}${bad.length ? '\n   ' + bad.slice(0, 6).join('\n   ') : ''}`);
}
