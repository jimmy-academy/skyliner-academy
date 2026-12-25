// Headless smoke test: run each level with no input and report throughput,
// stuck trains and score. Usage: npm run sim [levelId] [bot]
import { LEVELS } from '../src/game/levels';
import { Sim } from '../src/game/sim';
import { NET } from '../src/game/network';
import { bot } from './bot';

const only = process.argv[2];
const useBot = process.argv[3] !== 'idle';
console.log('edges', NET.edges.length, 'nodes', NET.nodes.length, 'cJ-s', (NET.ch.cJ - NET.ch.s).toFixed(2), 'len', NET.M.len.toFixed(1), NET.B.len.toFixed(1));
for (const lv of LEVELS) {
  if (only && only !== 'all' && lv.id !== only) continue;
  for (const mode of useBot ? ['idle', 'bot'] : ['idle']) {
    const s = new Sim(lv);
    const stuck = new Map<number, number>();
    let maxStuck = 0;
    let stuckCode = '';
    const dt = 1 / 20;
    let acc = 0;
    while (!s.done) {
      s.step(dt);
      acc += dt;
      if (mode === 'bot' && acc >= 0.5) {
        acc = 0;
        bot(s);
      }
      for (const tr of s.trains) {
        const n = tr.v < 0.001 && tr.state === 'run' ? (stuck.get(tr.id) || 0) + dt : 0;
        stuck.set(tr.id, n);
        if (n > maxStuck) {
          maxStuck = n;
          stuckCode = `${tr.code}@${tr.route[tr.ri].e.name}:${tr.reason}`;
        }
      }
      s.sfx.length = 0;
      s.fx.length = 0;
    }
    console.log(
      `${lv.id.padEnd(6)} ${mode.padEnd(4)} score=${String(s.score).padStart(5)} deliv=${String(Math.round(s.delivered)).padStart(5)} pen=${String(Math.round(s.penalty)).padStart(5)} (ov ${Math.round(s.pen.over)} pr ${Math.round(s.pen.prio)} in ${Math.round(s.pen.incident)}) trains=${s.trains.length} depot=${s.depot.length} maxStuck=${maxStuck.toFixed(0)}s ${stuckCode} stars=${s.stars}`,
    );
  }
}
