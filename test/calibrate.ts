// Prints suggested star thresholds: idle play must not pass, the reference bot earns 3 stars.
import { LEVELS } from '../src/game/levels';
import { Sim } from '../src/game/sim';
import { bot } from './bot';

const run = (id: string, useBot: boolean) => {
  const s = new Sim(LEVELS.find((l) => l.id === id)!);
  let acc = 0;
  while (!s.done) {
    s.step(0.05);
    acc += 0.05;
    if (useBot && acc >= 0.5) {
      acc = 0;
      bot(s);
    }
    s.sfx.length = 0;
    s.fx.length = 0;
  }
  return s.score;
};
const r50 = (v: number) => Math.round(v / 50) * 50;
const pick = process.argv[2];
for (const lv of LEVELS) {
  if (pick && !lv.id.startsWith(pick)) continue;
  const idle = run(lv.id, false);
  const b = run(lv.id, true);
  const lo = Math.max(idle, 0.5 * b);
  const st = [lo + 0.15 * (b - lo), lo + 0.5 * (b - lo), lo + 0.8 * (b - lo)].map(r50);
  console.log(`${lv.id.padEnd(6)} idle=${idle} bot=${b} stars: [${st.join(', ')}]  (current ${lv.stars.join(', ')})`);
}
