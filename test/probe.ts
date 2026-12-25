// Usage: npx tsx test/probe.ts <levelId> [idle|bot] — where does a level lose points?
import { LEVELS } from '../src/game/levels';
import { Sim } from '../src/game/sim';
import { NET } from '../src/game/network';
import { bot } from './bot';
const id = process.argv[2];
for (const mode of process.argv[3] ? [process.argv[3]] : ['idle', 'bot']) {
  const s = new Sim(LEVELS.find((l) => l.id === id)!);
  const ov: Record<string, number> = {};
  let acc = 0;
  while (!s.done) {
    s.step(0.05);
    acc += 0.05;
    if (mode === 'bot' && acc >= 0.5) { acc = 0; bot(s); }
    for (const st of NET.stations) for (const ln of ['A', 'T'] as const) for (const d of [0, 1] as const)
      if (s.over[st.id][ln][d]) { const k = st.id + ln + (d ? '▼' : '▲'); ov[k] = (ov[k] || 0) + 0.05; }
    s.sfx.length = 0; s.fx.length = 0;
  }
  console.log(mode, 'score', s.score, 'deliv', Math.round(s.delivered), 'pen', JSON.stringify(Object.fromEntries(Object.entries(s.pen).map(([k, v]) => [k, Math.round(v as number)]))), 'trains', s.trains.length, 'depot', s.depot.length);
  console.log('  overflow seconds:', Object.entries(ov).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${Math.round(v)}`).join(' '));
}
