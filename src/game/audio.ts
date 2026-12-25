// Small procedural Web Audio sound set — no samples.

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;
const last: Record<string, number> = {};

export function unlock() {
  try {
    if (!ac) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    }
    if (ac.state === 'suspended') void ac.resume();
  } catch {
    /* audio is optional */
  }
}

export function setMuted(m: boolean) {
  muted = m;
  if (master && ac) master.gain.setTargetAtTime(m ? 0 : 0.5, ac.currentTime, 0.02);
}

function tone(f: number, at: number, dur: number, vol: number, type: OscillatorType = 'sine', slide = 0) {
  if (!ac || !master) return;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, at);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  g.connect(master);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function click(at: number, freq: number, vol: number, dur = 0.035) {
  if (!ac || !master) return;
  const n = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = 1.4;
  const g = ac.createGain();
  g.gain.value = vol;
  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(at);
}

export function play(name: string) {
  if (!ac || muted) return;
  const now = ac.currentTime;
  if (last[name] && now - last[name] < 0.07) return;
  last[name] = now;
  switch (name) {
    case 'snap': // tactile lever switch
      click(now, 2600, 0.5);
      tone(150, now, 0.09, 0.35, 'sine', -70);
      click(now + 0.045, 1500, 0.22, 0.02);
      break;
    case 'pick':
      click(now, 3200, 0.22, 0.02);
      tone(520, now, 0.06, 0.08);
      break;
    case 'drop':
      tone(196, now, 0.12, 0.3, 'sine', -60);
      click(now, 1900, 0.3);
      break;
    case 'cancel':
      tone(300, now, 0.1, 0.1, 'sine', -120);
      break;
    case 'chime': // departure chime
      tone(784, now, 0.5, 0.16);
      tone(1568, now, 0.3, 0.03);
      tone(1046.5, now + 0.13, 0.6, 0.16);
      tone(2093, now + 0.13, 0.3, 0.03);
      break;
    case 'ping':
      tone(1318.5, now, 0.35, 0.09);
      break;
    case 'alert':
      tone(880, now, 0.22, 0.11, 'triangle');
      tone(659.3, now + 0.16, 0.34, 0.11, 'triangle');
      break;
    case 'good':
      tone(659.3, now, 0.2, 0.09);
      tone(987.8, now + 0.08, 0.3, 0.09);
      break;
    case 'star':
      tone(1046.5, now, 0.5, 0.14);
      tone(1568, now + 0.02, 0.5, 0.08);
      tone(2093, now + 0.04, 0.45, 0.05);
      break;
    case 'fail':
      tone(392, now, 0.3, 0.12, 'triangle');
      tone(311, now + 0.22, 0.5, 0.12, 'triangle');
      break;
  }
}
