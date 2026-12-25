// Checks emergency cross-line working and waking the spare train in the siding.
import { LEVELS } from '../src/game/levels';
import { Sim } from '../src/game/sim';

const s = new Sim({ ...LEVELS.find((l) => l.id === 'l4')!, script: () => {} });
const log: string[] = [];
const watch = new Map<string, string>();
const order = (what: string, zones: ReturnType<Sim['depotZones']>, st: string, dir: number) => {
  const z = zones.find((q) => q.st === st && q.dir === dir);
  log.push(`${what}: ${z ? z.label : 'NO ZONE'}`);
  z?.exec();
};
for (let k = 0; k < 20; k++) s.step(0.05);
const t = s.depot.find((d) => d.line === 'T')!;
order(`depot ${t.code} (TCL) → 機場 往香港`, s.depotZones(t), 'AIR', 0);
watch.set(t.code, 'AIR');
const a = s.depot.find((d) => d.line === 'A')!;
order(`depot ${a.code} (AEL) → 南昌 往東涌`, s.depotZones(a), 'NAC', 1);
watch.set(a.code, 'NAC');
const pk = s.trains.find((q) => q.state === 'parked')!;
order(`siding ${pk.code} → 奧運 往香港`, s.trainZones(pk), 'OLY', 0);
watch.set(pk.code, 'OLY');
const seen = new Set<string>();
let maxStuck = 0;
const still = new Map<number, number>();
while (s.t < 400) {
  s.step(0.05);
  for (const tr of s.trains) {
    const n = tr.v < 0.001 && tr.state === 'run' ? (still.get(tr.id) || 0) + 0.05 : 0;
    still.set(tr.id, n);
    maxStuck = Math.max(maxStuck, n);
    const want = watch.get(tr.code);
    if (want && !seen.has(tr.code) && tr.mission === 'service' && tr.state === 'dwell' && tr.dwellEdge?.station?.id === want) {
      seen.add(tr.code);
      log.push(`t=${s.t.toFixed(0)}s ${tr.code} (a ${tr.line} train) in service at ${want} working line ${tr.serve}`);
    }
  }
  s.sfx.length = 0;
  s.fx.length = 0;
}
for (const code of watch.keys()) {
  const tr = s.trains.find((q) => q.code === code);
  log.push(`${code}: ${tr ? `${tr.mission}, working ${tr.serve}, load ${Math.round(tr.load)}, on ${tr.route[tr.ri].e.name}` : 'back in depot'}`);
}
log.push(`arrived ${seen.size}/3, longest stop ${maxStuck.toFixed(0)}s`);
console.log(log.join('\n'));
