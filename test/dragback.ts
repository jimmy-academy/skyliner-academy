// Stress test for "drag a running train to another station" (ahead or behind):
// issues the order on random trains every few seconds and checks nothing jams.
import { LEVELS } from '../src/game/levels';
import { Sim } from '../src/game/sim';

const ids = process.argv.length > 2 ? process.argv.slice(2) : ['l5', 'l6', 'l10', 's1998'];
for (const id of ids) {
  const s = new Sim({ ...LEVELS.find((l) => l.id === id)!, script: () => {} });
  const stuck = new Map<number, number>();
  let maxStuck = 0;
  let where = '';
  let orders = 0;
  let arrived = 0;
  let next = 5;
  const pending = new Set<number>();
  while (!s.done) {
    s.step(0.05);
    if (s.t >= next) {
      next = s.t + 6;
      const c = s.trains.map((t) => ({ t, z: s.trainZones(t).filter((q) => q.kind === 'reverse') })).filter((q) => q.z.length);
      if (c.length) {
        const pick = c[Math.floor(s.rand() * c.length)];
        pick.z[Math.floor(s.rand() * pick.z.length)].exec();
        if (pick.t.mission === 'clear') {
          orders++;
          pending.add(pick.t.id);
        }
      }
    }
    for (const tr of s.trains) {
      if (pending.has(tr.id) && tr.mission === 'service') {
        pending.delete(tr.id);
        arrived++;
      }
      const n = tr.v < 0.001 && tr.state === 'run' ? (stuck.get(tr.id) || 0) + 0.05 : 0;
      stuck.set(tr.id, n);
      if (n > maxStuck) {
        maxStuck = n;
        where = `${tr.code}@${tr.route[tr.ri].e.name}:${tr.reason}:${tr.mission}`;
      }
    }
    s.sfx.length = 0;
    s.fx.length = 0;
  }
  console.log(`${id}: orders=${orders} completed=${arrived} stillRunning=${pending.size} trains=${s.trains.length} maxStuck=${maxStuck.toFixed(0)}s ${where}`);
}
