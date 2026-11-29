// 訓練(M0)#9 退場&救出 / #10 単独の終盤ダンジョン の進行の判定(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」)。
// 受け入れ条件 1(どちらの枝も最後まで通る)・5(30秒は gameTime・ポップアップ中は進まない・必ず1段上がって m0-rank)・
// 6(武器箱はランク説明の後だけ・受け取るまで封印)・7(端末→最後の一文→任務達成)を純関数の段で固定する。
import { describe, it, expect } from 'vitest';
import {
  m0CutsceneNext, m0CutsceneFade, shouldStartM0Cutscene, M0_CS_LINES, M0_CS_FADE_MS,
  m0DungeonInitial, m0DungeonStep, m0DungeonRightWallUp, m0DungeonEnemyType, m0DungeonSpawnPoint, m0SwarmLayout,
  m0JumpTelegraphProgress, m0CsRunK, m0CsDuoEnterK,
  M0_DUNGEON_QUIET_MS, M0_DUNGEON_CYCLE_MS, M0_DUNGEON_PEAK_COUNT, M0_RANK_POPUP_BEAT_MS, M0_REPORT_HOLD_MS,
  M0_TERMINAL_X, M0_TERMINAL_Y, M0_DUNGEON_LEFT_X, M0_DUNGEON_START_X, M0_DUNGEON_RIGHT_X, M0_REPORT_TEXT, M0_DUNGEON_RADIO,
  type M0CutsceneStage, type M0DungeonAction, type M0DungeonInput, type M0DungeonState,
} from './m0Finale';
import { AREA_THRESHOLDS_BASE } from './enemyUtils';

const ALL_STAGES: M0CutsceneStage[] = ['fade-out', 'set', 'fade-in', 'greg-jump', 'greg-line', 'flare-fly', 'flare-jump', 'mira', 'glen', 'jun', 'run', 'fade-out-2', 'warp', 'fade-in-2', 'done'];

/** 台詞は出たら3.3秒で流れ切る・跳びは1.5秒で着地する、という素直な世界で #9 を最後まで回す。 */
const runCutscene = (): M0CutsceneStage[] => {
  const seen: M0CutsceneStage[] = ['fade-out'];
  let stage: M0CutsceneStage = 'fade-out';
  let at = 0;
  for (let t = 0; t < 60000 && stage !== 'done'; t += 16) {
    const el = t - at;
    const next = m0CutsceneNext(stage, el, { lineDone: el > 3300, hunterLanded: el > 1500, flareFlightMs: 350 });
    if (next !== stage) { stage = next; at = t; seen.push(stage); }
  }
  return seen;
};

describe('#9 の発火(被弾 or 撃破の早い方)', () => {
  const g = { hunterSpawned: true, started: false, hitSinceHunter: false, hunterAlive: true };
  it('ハンターが居て被弾していない間は始まらない', () => {
    expect(shouldStartM0Cutscene(g)).toBe(false);
  });
  it('被弾1回で始まる(本線)', () => {
    expect(shouldStartM0Cutscene({ ...g, hitSinceHunter: true })).toBe(true);
  });
  it('ハンター撃破でも始まる(保険の枝)', () => {
    expect(shouldStartM0Cutscene({ ...g, hunterAlive: false })).toBe(true);
  });
  it('ハンターを出す前・始めた後は始まらない(1出撃1回)', () => {
    expect(shouldStartM0Cutscene({ ...g, hunterSpawned: false, hitSinceHunter: true })).toBe(false);
    expect(shouldStartM0Cutscene({ ...g, started: true, hitSinceHunter: true })).toBe(false);
  });
});

describe('#9 の段階(段階×時刻→次の段階)', () => {
  it('上から順に全段階を1度ずつ通って done に着く(飛ばさない・戻らない)', () => {
    expect(runCutscene()).toEqual(ALL_STAGES);
  });
  it('台詞が流れ切るまでは次の台詞の段へ進まない', () => {
    for (const st of ['greg-line', 'mira', 'glen', 'jun'] as M0CutsceneStage[]) {
      expect(m0CutsceneNext(st, 99999, { lineDone: false, hunterLanded: true, flareFlightMs: 350 }), st).toBe(st);
    }
  });
  it('跳びが着地するまでは次へ進まない(グレッグへ/フレアへ)', () => {
    expect(m0CutsceneNext('greg-jump', 99999, { lineDone: true, hunterLanded: false, flareFlightMs: 350 })).toBe('greg-jump');
    expect(m0CutsceneNext('flare-jump', 99999, { lineDone: true, hunterLanded: false, flareFlightMs: 350 })).toBe('flare-jump');
  });
  it('台詞は社長確定の文面(一字一句)', () => {
    expect(M0_CS_LINES['greg-line']).toEqual({ speaker: 'グレッグ', text: 'ぐぁ！お前ら逃げろ！' });
    expect(M0_CS_LINES.mira).toEqual({ speaker: 'ミラ', text: 'こっちだよ！' });
    expect(M0_CS_LINES.glen).toEqual({ speaker: 'グレン', text: 'おい、走れ！' });
    expect(M0_CS_LINES.jun).toEqual({ speaker: 'ジュン', text: 'グレッグさん……！' });
    expect(M0_DUNGEON_RADIO).toEqual({ speaker: 'ジュン', text: '……はぐれました。先に出口で待ってます！' });
    expect(M0_REPORT_TEXT).toBe('座標を確認。帰還する。');
  });
  it('暗転は「暗くなる→暗いまま置き直す→明ける」の順で、明けている段では幕が無い', () => {
    expect(m0CutsceneFade('fade-out')).toBe('out');
    expect(m0CutsceneFade('set')).toBe('out');
    expect(m0CutsceneFade('fade-in')).toBe('in');
    expect(m0CutsceneFade('greg-jump')).toBeNull();
    expect(m0CutsceneFade('fade-out-2')).toBe('out');
    expect(m0CutsceneFade('warp')).toBe('out');
    expect(m0CutsceneFade('fade-in-2')).toBe('in');
    expect(m0CutsceneFade('done')).toBeNull();
    expect(m0CutsceneNext('fade-out', M0_CS_FADE_MS - 1, { lineDone: true, hunterLanded: true, flareFlightMs: 350 })).toBe('fade-out');
  });
  it('動きは加減速つき(走りの立ち上がり・二人組の入り・慣性MUST)', () => {
    expect(m0CsRunK(0)).toBe(0);
    expect(m0CsRunK(10)).toBeLessThan(0.05); // 立ち上がりはゆっくり
    expect(m0CsRunK(10000)).toBe(1);
    expect(m0CsDuoEnterK(0)).toBe(0);
    expect(m0CsDuoEnterK(100000)).toBe(1);
    expect(m0CsDuoEnterK(450)).toBeGreaterThan(0.5); // 勢いよく入って減速して止まる(easeOut)
  });
});

// 受け入れ条件3(赤い予告の掟②③): 溜めの頭で出て(進み0)、着地の瞬間に消え切る(進み1)。
describe('#9 の跳びの予告', () => {
  it('溜めの頭で 0、着地で 1(途中は単調に増える)', () => {
    expect(m0JumpTelegraphProgress(1000, 1000, 2500)).toBe(0);
    expect(m0JumpTelegraphProgress(2500, 1000, 2500)).toBe(1);
    expect(m0JumpTelegraphProgress(1750, 1000, 2500)).toBeCloseTo(0.5);
    expect(m0JumpTelegraphProgress(999, 1000, 2500)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// #10 を回す小さな世界: ポップアップ(押されたら閉じるまでループが止まる)・通信・帯・敵の数・プレイヤーの位置を持つ。
// ---------------------------------------------------------------------------
interface World {
  t: number; popup: string | null; line: boolean; wall: boolean; alive: number; flare: boolean;
  px: number; py: number; box: boolean; rightWall: boolean;
  log: { t: number; a: M0DungeonAction }[]; popupsSeen: string[];
}
const newWorld = (): World => ({
  t: 0, popup: null, line: false, wall: false, alive: 0, flare: false, px: M0_DUNGEON_START_X, py: 0,
  box: false, rightWall: true, log: [], popupsSeen: [],
});
const stepWorld = (w: World, s: M0DungeonState, dtMs: number): M0DungeonState => {
  const input: M0DungeonInput = {
    gameTime: w.t, dtMs, popupOpen: w.popup !== null, lineDone: !w.line, torchNear: true,
    aliveEnemies: w.alive, hasFlare: w.flare, wallIdle: !w.wall, playerX: w.px, playerY: w.py,
  };
  const r = m0DungeonStep(s, input);
  for (const a of r.actions) {
    w.log.push({ t: w.t, a });
    if (a.kind === 'radio') w.line = true;
    if (a.kind === 'torch-popup') w.popup = 'm0-torch';
    if (a.kind === 'rank-popup') w.popup = 'm0-rank';
    if (a.kind === 'sub-popup') w.popup = 'm0-subweapon';
    if (a.kind === 'spawn' || a.kind === 'peak') w.alive += a.count;
    if (a.kind === 'swarm') w.alive += 9;
    if (a.kind === 'rank-up') w.wall = true;
    if (a.kind === 'place-box') { w.box = true; w.rightWall = false; }
  }
  if (w.popup) w.popupsSeen.push(w.popup);
  return r.state;
};

describe('#10 の30秒(受け入れ条件5)', () => {
  it('30秒(gameTime)で必ず1段上がり、帯→一拍→ m0-rank の順に出る', () => {
    const w = newWorld();
    let s = m0DungeonInitial(0);
    let cycleStartAt = -1, rankUpAt = -1, rankPopupAt = -1, wallClearAt = -1, peakAt = -1;
    for (let i = 0; i < 4000 && rankPopupAt < 0; i++) {
      w.t += 16;
      if (w.line && w.t > 3300) w.line = false;           // 無線が流れ切る
      if (w.popup) { w.popup = null; continue; }           // ポップアップの間はループが止まる=ここでは1フレームで閉じる(進まない)
      if (w.wall && rankUpAt >= 0 && w.t >= rankUpAt + 4000) { w.wall = false; if (wallClearAt < 0) wallClearAt = w.t; } // 帯は約4秒
      const prev = s.phase;
      s = stepWorld(w, s, 16);
      if (prev === 'torch' && s.phase === 'cycle') cycleStartAt = w.t;
      for (const l of w.log.filter(l => l.t === w.t)) {
        if (l.a.kind === 'peak') peakAt = w.t;
        if (l.a.kind === 'rank-up') rankUpAt = w.t;
        if (l.a.kind === 'rank-popup') rankPopupAt = w.t;
      }
    }
    expect(cycleStartAt).toBeGreaterThan(0);
    expect(peakAt - cycleStartAt).toBeGreaterThanOrEqual(M0_DUNGEON_QUIET_MS - 16);
    expect(peakAt - cycleStartAt).toBeLessThanOrEqual(M0_DUNGEON_QUIET_MS + 16);
    expect(rankUpAt - cycleStartAt).toBeGreaterThanOrEqual(M0_DUNGEON_CYCLE_MS - 16);
    expect(rankUpAt - cycleStartAt).toBeLessThanOrEqual(M0_DUNGEON_CYCLE_MS + 16);
    expect(w.log.filter(l => l.a.kind === 'rank-up')).toHaveLength(1); // 1段だけ
    expect(rankPopupAt - wallClearAt).toBeGreaterThanOrEqual(M0_RANK_POPUP_BEAT_MS); // 帯が流れ切ってから一拍
    expect(w.popupsSeen).toContain('m0-rank');
  });

  it('ポップアップ中は数えない(popupOpen の間は一巡の経過が増えない)', () => {
    let s: M0DungeonState = { ...m0DungeonInitial(0), phase: 'cycle', cycleMs: 5000, lastQuietSpawnMs: 4000 };
    const base: M0DungeonInput = { gameTime: 0, dtMs: 1000, popupOpen: true, lineDone: true, torchNear: true, aliveEnemies: 2, hasFlare: false, wallIdle: true, playerX: 3600, playerY: 0 };
    for (let i = 0; i < 60; i++) s = m0DungeonStep(s, { ...base, gameTime: i * 1000 }).state;
    expect(s.cycleMs).toBe(5000);
    expect(s.phase).toBe('cycle');
  });

  it('10秒でピークを一括(盤面をピークの数まで)・以後は倒した分を即補充', () => {
    const s: M0DungeonState = { ...m0DungeonInitial(0), phase: 'cycle', cycleMs: M0_DUNGEON_QUIET_MS - 1, lastQuietSpawnMs: 0 };
    const base: M0DungeonInput = { gameTime: 1, dtMs: 16, popupOpen: false, lineDone: true, torchNear: true, aliveEnemies: 2, hasFlare: false, wallIdle: true, playerX: 3600, playerY: 0 };
    const r1 = m0DungeonStep(s, base);
    expect(r1.actions).toContainEqual({ kind: 'peak', count: M0_DUNGEON_PEAK_COUNT - 2 });
    const r2 = m0DungeonStep(r1.state, { ...base, aliveEnemies: M0_DUNGEON_PEAK_COUNT - 3 });
    expect(r2.actions).toContainEqual({ kind: 'spawn', count: 3 });
  });
});

describe('#10 の武器箱と端末(受け入れ条件6・7)', () => {
  /** 最初から最後まで回して、行動の並びを返す。 */
  const runAll = (): World => {
    const w = newWorld();
    let s = m0DungeonInitial(0);
    for (let i = 0; i < 20000 && s.phase !== 'done'; i++) {
      w.t += 16;
      if (w.line && w.t > 3300) w.line = false;
      if (w.popup) { w.popup = null; continue; }
      if (w.wall && w.log.some(l => l.a.kind === 'rank-up' && w.t > l.t + 4000)) w.wall = false;
      if (w.box && !w.flare && w.log.some(l => l.a.kind === 'place-box' && w.t > l.t + 1500)) w.flare = true; // 歩いて受け取る
      if (s.phase === 'run') w.px = Math.min(M0_TERMINAL_X, w.px + 2); // 端末へ歩く
      s = stepWorld(w, s, 16);
    }
    return w;
  };
  it('武器箱はランク説明の後にだけ現れ、受け取ってから m0-subweapon → 群れ → 端末 → 最後の一文 → 任務達成', () => {
    const w = runAll();
    const order = w.log.map(l => l.a.kind).filter(k => k !== 'spawn');
    expect(order).toEqual(['radio', 'place-torches', 'torch-popup', 'peak', 'rank-up', 'rank-popup', 'place-box', 'sub-popup', 'swarm', 'report', 'win']);
    const reportAt = w.log.find(l => l.a.kind === 'report')!.t;
    const winAt = w.log.find(l => l.a.kind === 'win')!.t;
    expect(winAt - reportAt).toBeGreaterThanOrEqual(M0_REPORT_HOLD_MS); // 一文が出てから任務達成
  });
  it('フレアを受け取るまでは m0-subweapon も群れも出ない(サブウェポンの封印は箱を開けるまで)', () => {
    let s: M0DungeonState = { ...m0DungeonInitial(0), phase: 'box' };
    const base: M0DungeonInput = { gameTime: 0, dtMs: 16, popupOpen: false, lineDone: true, torchNear: true, aliveEnemies: 0, hasFlare: false, wallIdle: true, playerX: M0_TERMINAL_X, playerY: 0 };
    for (let i = 0; i < 200; i++) {
      const r = m0DungeonStep(s, { ...base, gameTime: i * 16 });
      expect(r.actions).toEqual([]);
      s = r.state;
    }
    expect(m0DungeonStep(s, { ...base, hasFlare: true }).actions).toEqual([{ kind: 'sub-popup' }]);
  });
  it('端末は群れの後(run)でだけ効く=ランクの前に端末へ着いても終わらない', () => {
    const s: M0DungeonState = { ...m0DungeonInitial(0), phase: 'cycle', cycleMs: 1000 };
    const r = m0DungeonStep(s, { gameTime: 0, dtMs: 16, popupOpen: false, lineDone: true, torchNear: true, aliveEnemies: 2, hasFlare: false, wallIdle: true, playerX: M0_TERMINAL_X, playerY: M0_TERMINAL_Y });
    expect(r.actions.some(a => a.kind === 'report' || a.kind === 'win')).toBe(false);
  });
  it('右の壁は武器箱が出るまで', () => {
    expect(m0DungeonRightWallUp('cycle')).toBe(true);
    expect(m0DungeonRightWallUp('rank-popup')).toBe(true);
    expect(m0DungeonRightWallUp('box')).toBe(false);
    expect(m0DungeonRightWallUp('run')).toBe(false);
  });
});

// 受け入れ条件4: 敵は右からのみ・バットとスケルトンのみ。座標の並び。
describe('#10 の敵と場所', () => {
  it('湧く型はバットとスケルトンだけ', () => {
    const types = new Set(Array.from({ length: 30 }, (_, i) => m0DungeonEnemyType(i)));
    expect([...types].sort()).toEqual(['bat', 'skeleton']);
  });
  it('湧く点は画面の右端より外で、プレイヤーより右', () => {
    for (let k = 0; k < 10; k++) {
      const p = m0DungeonSpawnPoint(4000, 3700, k, () => 0.5);
      expect(p.x).toBeGreaterThan(4000);
      expect(p.x).toBeGreaterThan(3700);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(100);
    }
  });
  it('群れは端末の手前・右の壁があった所より奥', () => {
    for (const p of m0SwarmLayout(9)) {
      expect(p.x).toBeLessThan(M0_TERMINAL_X);
      expect(p.x).toBeGreaterThan(M0_DUNGEON_RIGHT_X);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(100);
    }
  });
  it('開始位置・壁・端末の並び(デンジャー区域の中・区域の境5000より手前)', () => {
    expect(M0_DUNGEON_LEFT_X).toBeLessThan(M0_DUNGEON_START_X);
    expect(M0_DUNGEON_START_X).toBeLessThan(M0_DUNGEON_RIGHT_X);
    expect(M0_DUNGEON_RIGHT_X).toBeLessThan(M0_TERMINAL_X);
    expect(M0_DUNGEON_LEFT_X).toBeGreaterThan(AREA_THRESHOLDS_BASE[1]);
    expect(M0_TERMINAL_X).toBeLessThan(AREA_THRESHOLDS_BASE[2]);
  });
});
