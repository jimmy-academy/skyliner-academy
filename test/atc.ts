// Headless run of the airport game: idle and with the reference player.
// usage: tsx test/atc.ts [level id]
import { LEVELS } from '../src/atc/levels';
import { AirSim } from '../src/atc/air';
import { GroundSim } from '../src/atc/ground';
import { airBot, groundBot } from '../src/atc/bot';

const only = process.argv[2];
const r50 = (v: number) => Math.round(v / 50) * 50;
for (const lv of LEVELS) {
  if (only && lv.id !== only) continue;
  const res: number[] = [];
  let extra = '';
  for (const play of [false, true]) {
    const s = lv.pos === 'air' ? new AirSim(lv) : new GroundSim(lv);
    let acc = 0;
    let stuck = 0;
    let where = '';
    while (!s.done) {
      s.step(0.05);
      acc += 0.05;
      if (play && acc >= 0.25) {
        acc = 0;
        if (s instanceof AirSim) airBot(s);
        else groundBot(s);
      }
      const list: { x: number; y: number; f: { code: string }; st: string }[] = s instanceof AirSim ? s.planes : s.craft;
      for (const p of list) if (!Number.isFinite(p.x + p.y)) throw new Error('NaN ' + p.f.code + ' ' + p.st);
      if (s instanceof GroundSim) for (const c of s.craft) if (c.st === 'taxi' && !c.queued && c.still > stuck && (c.stand || !c.arr)) { stuck = c.still; where = `${c.f.code}@${c.route[c.ri].name}`; }
      s.sfx.length = 0;
      s.fx.length = 0;
    }
    res.push(s.score);
    extra += `\n     ${play ? 'bot ' : 'idle'} flights=${s.flights} carried=${s.carried} delay=${Math.round(s.pen.delay)} inc=${Math.round(s.pen.incident)} fuel=${Math.round(s.pen.fuel)} mood=${Math.round(s.mood.value)}`
      + (s instanceof AirSim ? ` div=${s.diverted} conf=${s.conflicts}` : ` arounds=${JSON.stringify(s.why)} longestStop=${Math.round(stuck)}s ${where}`);
  }
  const [idle, bot] = res;
  const lo = Math.max(idle, 0.5 * bot);
  const st = [0.15, 0.5, 0.8].map((k) => r50(lo + k * (bot - lo)));
  console.log(`${lv.id.padEnd(6)} idle=${idle} bot=${bot} stars: [${st.join(', ')}]${extra}`);
}
