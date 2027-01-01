import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, Hud } from './game/game';
import { LEVELS } from './game/levels';
import type { LevelDef, Sim } from './game/sim';
import { PAX } from './game/sim';
import * as audio from './game/audio';

interface Save {
  stars: Record<string, number>;
  best: Record<string, number>;
  free: boolean;
  muted: boolean;
  theme: 'auto' | 'day' | 'night';
}

const KEY = 'tsyocc.v1';
const loadSave = (): Save => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    const theme = s.theme === 'day' || s.theme === 'night' ? s.theme : 'auto';
    return { stars: s.stars || {}, best: s.best || {}, free: !!s.free, muted: !!s.muted, theme };
  } catch {
    return { stars: {}, best: {}, free: false, muted: false, theme: 'auto' };
  }
};
const store = (s: Save) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
};

import type { NetId } from './game/netkit';
const netOf = (l: LevelDef): NetId => l.net || 'tcl';
const NETS: { id: NetId; name: string }[] = [
  { id: 'tcl', name: '機場快綫＋東涌綫' },
  { id: 'eal', name: '東鐵綫' },
  { id: 'tkl', name: '將軍澳綫' },
  { id: 'lrt', name: '輕鐵 614P／615P' },
];
/** level ids are a letter for the line followed by the level number */
const PREFIX: Record<NetId, string> = { tcl: 'l', eal: 'e', tkl: 'k', lrt: 'r' };

const unlocked = (lv: LevelDef, sv: Save): boolean => {
  if (sv.free || lv.special === 'day') return true; // all-day mode is open from the start
  const pre = PREFIX[netOf(lv)];
  if (lv.special) return (sv.stars[`${pre}5`] || 0) >= 1;
  if (lv.num === 1) return true;
  return (sv.stars[`${pre}${lv.num - 1}`] || 0) >= 1;
};

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r < 10 ? '0' : ''}${r}`;
};

const hm = (h: number) => {
  const x = ((h % 24) + 24) % 24;
  const hh = Math.floor(x);
  const mm = Math.round((x - hh) * 60);
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
};

const Star = ({ on, size = 12 }: { on: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={on ? 'star on' : 'star'}>
    <path d="M12 2.6l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.6 6.1 20.8l1.2-6.6L2.5 9.6l6.6-.9z" />
  </svg>
);

const Icon = ({ d, fill }: { d: string; fill?: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [save, setSave] = useState<Save>(loadSave);
  const [screen, setScreen] = useState<'menu' | 'play' | 'result'>('menu');
  const [sel, setSel] = useState<string>(() => {
    const sv = loadSave();
    const first = LEVELS.filter((l) => !l.special && netOf(l) === 'tcl');
    const next = first.find((l) => !(sv.stars[l.id] >= 1)) || first[first.length - 1];
    return next.id;
  });
  const [level, setLevel] = useState<LevelDef | null>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [day, setDay] = useState(false);
  // true once the game's files are stored on the device and it can be played with no network
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const on = () => setOffline(true);
    window.addEventListener('offline-ready', on);
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r && r.active && on()).catch(() => {});
    return () => window.removeEventListener('offline-ready', on);
  }, []);
  const [result, setResult] = useState<{ stars: number; score: number; best: boolean; misroutes: number; carried: number; lapses: number; cost: number } | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const g = new Game(canvas.current!);
    game.current = g;
    g.onHud = setHud;
    audio.setMuted(saveRef.current.muted);
    g.onDay = setDay;
    g.setTheme(saveRef.current.theme);
    (window as unknown as { __game: Game }).__game = g;
    return () => g.destroy();
  }, []);

  useEffect(() => {
    const g = game.current;
    if (!g) return;
    g.onDone = (s: Sim) => {
      const sv = saveRef.current;
      const stars = s.stars;
      const score = s.score;
      const id = s.level.id;
      const best = score > (sv.best[id] || 0);
      const ns: Save = {
        ...sv,
        stars: { ...sv.stars, [id]: Math.max(sv.stars[id] || 0, stars) },
        best: { ...sv.best, [id]: Math.max(sv.best[id] || 0, score) },
      };
      setSave(ns);
      store(ns);
      setResult({
        stars, score, best, misroutes: s.misroutes,
        carried: Math.round(s.delivered) * PAX,
        lapses: Math.round(s.pen.over + s.pen.prio + s.pen.incident + s.pen.misroute) * PAX,
        cost: Math.round(s.pen.cost) * PAX,
      });
      setScreen('result');
      audio.play(stars > 0 ? 'star' : 'fail');
    };
  }, []);

  const start = useCallback((lv: LevelDef) => {
    audio.unlock();
    setLevel(lv);
    setSel(lv.id);
    setResult(null);
    setScreen('play');
    game.current?.startLevel(lv);
    audio.play('chime');
  }, []);

  const openMenu = () => {
    game.current?.setPaused(true);
    setScreen('menu');
  };

  const resume = () => {
    game.current?.setPaused(false);
    setScreen('play');
  };

  const toggleMute = () => {
    const ns = { ...save, muted: !save.muted };
    setSave(ns);
    store(ns);
    audio.unlock();
    audio.setMuted(ns.muted);
  };

  // automatic (follows the game clock) → always day → always night
  const toggleDay = () => {
    const next = save.theme === 'auto' ? 'day' : save.theme === 'day' ? 'night' : 'auto';
    const ns: Save = { ...save, theme: next };
    setSave(ns);
    store(ns);
    game.current?.setTheme(next);
  };

  const toggleFree = () => {
    const ns = { ...save, free: !save.free };
    setSave(ns);
    store(ns);
  };

  const g = game.current;
  const cur = LEVELS.find((l) => l.id === sel)!;
  const net = netOf(cur);
  const MAIN = LEVELS.filter((l) => !l.special && netOf(l) === net);
  const SPECIAL = LEVELS.filter((l) => l.special && netOf(l) === net);
  const pickNet = (id: NetId) => {
    if (id === net) return;
    const list = LEVELS.filter((l) => netOf(l) === id && !l.special);
    // the first level not yet passed, or the first one
    const next = list.find((l) => unlocked(l, save) && !(save.stars[l.id] >= 1)) || list[0];
    setSel(next.id);
  };
  // Goal bar: passengers carried so far against the three star targets. The first
  // star takes the first 60% of the bar so the three targets never crowd together.
  const rate = (() => {
    if (!hud) return { pos: () => 0, pace: 0, next: 0 };
    const [s1, s2, s3] = hud.goals;
    const pos = (v: number) => {
      if (v <= s1) return Math.max(0, (v / s1) * 60);
      if (v <= s2) return 60 + ((v - s1) / (s2 - s1)) * 20;
      return Math.min(100, 80 + ((v - s2) / (s3 - s2)) * 20);
    };
    const el = (hud.dur - hud.left) / hud.dur;
    return { pos, pace: pos(s1 * el), next: hud.score < s1 ? s1 : hud.score < s2 ? s2 : s3 };
  })();
  const playing = screen === 'play' && hud && !hud.demo && level;
  const inProgress = !!level && !!hud && !hud.demo && screen === 'menu' && hud.left > 0;
  const nextLevel = level ? LEVELS.find((l) => !l.special && netOf(l) === netOf(level) && l.num === level.num + 1) : null;

  return (
    <div className={day ? 'app day' : 'app'}>
      <canvas ref={canvas} className="map" />

      {playing && (
        <>
          <div className="hud">
            <div className="pill">
              <button className="lv" onClick={openMenu} aria-label="選擇關卡">
                {level.special === 'day' ? '全日' : level.special ? '特' : `${PREFIX[netOf(level)].toUpperCase()}${level.num}`}
              </button>
              <div className="goal" aria-label="載客目標">
                <div className="track">
                  <div className="fill" style={{ width: `${rate.pos(hud.score)}%` }} />
                  <i className="pace" style={{ left: `${rate.pace}%` }} />
                  {hud.goals.map((gl, i) => (
                    <span key={i} className={hud.score >= gl ? 'tick on' : 'tick'} style={{ left: `${60 + i * 20}%` }}>
                      <Star on={hud.score >= gl} size={11} />
                    </span>
                  ))}
                </div>
                <div className="count">
                  <b>{hud.score.toLocaleString()}</b> / {rate.next.toLocaleString()} 人
                </div>
              </div>
              <div className={hud.left < 30 ? 'time low' : 'time'}>
                <b>{hud.clock}</b>
                <span>剩 {fmt(hud.left)}</span>
              </div>
              <button className="btn spd" onClick={() => g?.setSpeed(hud.speed === 3 ? 1 : hud.speed + 1)} aria-label="速度">
                {hud.speed}x
              </button>
              <button className="btn" onClick={() => g?.setPaused(!hud.paused)} aria-label="暫停">
                {hud.paused ? <Icon d="M7 4.5v15l12-7.5z" fill /> : <Icon d="M8 5v14M16 5v14" />}
              </button>
              <button className="btn" onClick={toggleMute} aria-label="音效">
                {save.muted ? <Icon d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5" /> : <Icon d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.2 4.2 0 010 6M18.3 6.5a8 8 0 010 11" />}
              </button>
            </div>
            {hud.alert && (
              <div key={hud.alert.id} className={`alert tone-${hud.alert.tone}`}>
                {hud.alert.text}
              </div>
            )}
          </div>
          <div className={`mood m${hud.mood.value >= 80 ? 3 : hud.mood.value >= 60 ? 2 : hud.mood.value >= 40 ? 1 : 0}`} aria-label="乘客感受">
            <i>{hud.mood.value >= 80 ? '😀' : hud.mood.value >= 60 ? '🙂' : hud.mood.value >= 40 ? '😐' : '😠'}</i>
            <b>{hud.mood.value}</b>
            <span>{hud.mood.text}</span>
          </div>
          {hud.paused && (
            <button className="paused" onClick={() => g?.setPaused(false)}>
              已暫停 · 點擊繼續
            </button>
          )}
          <button className="fit theme" onClick={toggleDay} aria-label="切換日間或夜間地圖">
            {save.theme === 'auto' ? (
              <Icon d="M12 3a9 9 0 100 18 9 9 0 000-18zM12 3v18M12 7.5l4.2-2.4M12 12l7.6-4.4M12 16.5l8.6-5" />
            ) : save.theme === 'day' ? (
              <Icon d="M12 4V2M12 22v-2M4 12H2M22 12h-2M6.3 6.3L4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M12 7.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9z" />
            ) : (
              <Icon d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" />
            )}
          </button>
          <button className="fit" onClick={() => g?.fit()} aria-label="顯示全綫">
            <Icon d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </button>
        </>
      )}

      {screen === 'menu' && (
        <div className="scrim">
          <div className="sheet">
            <div className="head">
              <div>
                <h1>青衣車務控制中心</h1>
                <div className="lines" role="tablist" aria-label="選擇綫路">
                  {NETS.map((q) => (
                    <button key={q.id} role="tab" aria-selected={q.id === net} className={q.id === net ? `on ${q.id}` : q.id} onClick={() => pickNet(q.id)}>
                      {q.id === 'tcl' ? (
                        <>
                          <i className="dot a" />
                          <i className="dot t" />
                        </>
                      ) : (
                        <i className={`dot ${PREFIX[q.id]}`} />
                      )}
                      {q.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="opts">
                <button className="free" onClick={toggleDay} aria-label="切換日間或夜間地圖">
                  {save.theme === 'auto' ? '◐ 跟時間' : save.theme === 'day' ? '☀ 日間' : '☾ 夜間'}
                </button>
                <button className={save.free ? 'free on' : 'free'} onClick={toggleFree}>
                  自由選關
                </button>
              </div>
            </div>
            <div className="grid">
              {MAIN.map((l) => {
                const open = unlocked(l, save);
                return (
                  <button key={l.id} disabled={!open} className={`chip${sel === l.id ? ' sel' : ''}${open ? '' : ' lock'}`} onClick={() => setSel(l.id)}>
                    <b>{l.num}</b>
                    <span className="stars">
                      {[1, 2, 3].map((n) => (
                        <Star key={n} on={(save.stars[l.id] || 0) >= n} size={9} />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="specials">
              {SPECIAL.map((l) => {
                const open = unlocked(l, save);
                return (
                  <button key={l.id} disabled={!open} className={`sp${sel === l.id ? ' sel' : ''}${open ? '' : ' lock'}`} onClick={() => setSel(l.id)}>
                    <b>{l.special === 'misroute' ? '誤入' : l.special === 'day' ? '全日模式' : l.special}</b>
                    <span className="stars">
                      {[1, 2, 3].map((n) => (
                        <Star key={n} on={(save.stars[l.id] || 0) >= n} size={9} />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="info">
              <h2>{cur.special ? cur.title : `第 ${cur.num} 關｜${cur.title}`}</h2>
              <p>{unlocked(cur, save) ? cur.brief : cur.special ? '完成第 5 關後解鎖歷史特別關卡。' : '完成上一關後解鎖。'}</p>
              {unlocked(cur, save) && (
                <div className="target">
                  <span>
                    {hm(cur.clock[0])}–{hm(cur.clock[1])}（{Math.round(cur.dur / 60)} 分鐘）內載客
                  </span>
                  {cur.stars.map((n, i) => (
                    <em key={i}>
                      {'★'.repeat(i + 1)} {n.toLocaleString()}
                    </em>
                  ))}
                  <small>得分＝載客 − 服務失誤 − 行車成本。綫上每列車都要成本，用最少列車載最多乘客。</small>
                </div>
              )}
            </div>
            <div className="actions">
              {inProgress && (
                <button className="ghost" onClick={resume}>
                  繼續
                </button>
              )}
              <button className="go" disabled={!unlocked(cur, save)} onClick={() => start(cur)}>
                {inProgress && level?.id === cur.id ? '重新開始' : '開始當值'}
              </button>
            </div>
            {offline && <p className="offline">✓ 已儲存到裝置，無網絡亦可遊玩</p>}
            <a className="other" href="./atc/">赤鱲角空管 ›</a>
          </div>
        </div>
      )}

      {screen === 'result' && result && level && (
        <div className="scrim">
          <div className="sheet result">
            <div className="big">
              {[1, 2, 3].map((n) => (
                <span key={n} className="pop" style={{ animationDelay: `${n * 0.16}s` }}>
                  <Star on={result.stars >= n} size={46} />
                </span>
              ))}
            </div>
            <h2>{result.stars > 0 ? '當值完成' : '未達標'}</h2>
            <p className="lvname">{level.special ? level.title : `第 ${level.num} 關｜${level.title}`}</p>
            <div className="score">
              <b>{result.score.toLocaleString()}</b>
              <span>得分{result.best ? ' · 新紀錄' : ''}</span>
            </div>
            <div className="sums">
              <span>載客 {result.carried.toLocaleString()}</span>
              <span>服務失誤 −{result.lapses.toLocaleString()}</span>
              <span>行車成本 −{result.cost.toLocaleString()}</span>
            </div>
            {level.special === 'misroute' && <p className="note">{result.misroutes === 0 ? '零誤入' : `誤入 ${result.misroutes} 次`}</p>}
            <div className="actions">
              <button className="ghost" onClick={() => setScreen('menu')}>
                關卡
              </button>
              <button className="ghost" onClick={() => start(level)}>
                重試
              </button>
              {result.stars > 0 && nextLevel && (
                <button className="go" onClick={() => start(nextLevel)}>
                  下一關
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
