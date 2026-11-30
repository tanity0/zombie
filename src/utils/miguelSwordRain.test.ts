// ミゲルの新技「剣雨十字」(miguel-swordrain・miguelScript.ts / angelBossTick.ts)。
// ①剣の雨の落下点(7本・2本はプレイヤーの近く・サークル内・最小間隔) ②落下の時刻のずらし方
// ③剣ごとの予告の時刻=当たる時刻 ④十文字(縦→横)の段ごとの時刻・体力50%超では出ない・CD を固定する。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  planMiguelSwordRainPoints, planMiguelSwordRainTimes, planMiguelSwordRain,
  miguelSwordRainTelegraphProg, miguelSwordRainReady, pickMiguelMoveWithRain, pickMiguelMove, stepMiguelSwordRain,
  MIGUEL_SWORDRAIN_LINGER_MS, MIGUEL_SWORDRAIN_FADE_MS, MIGUEL_SWORDRAIN_BIG_TILT_COUNT,
  MIGUEL_SWORDRAIN_COUNT, MIGUEL_SWORDRAIN_NEAR_COUNT, MIGUEL_SWORDRAIN_NEAR_RADIUS,
  MIGUEL_SWORDRAIN_RADIUS, MIGUEL_SWORDRAIN_MIN_SPACING, MIGUEL_SWORDRAIN_SPREAD_MS,
  MIGUEL_SWORDRAIN_WINDUP_MS, MIGUEL_SWORDRAIN_CD_MS, MIGUEL_SWORDRAIN_DAMAGE_MULT,
} from './miguelScript';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, clearAngelPlayback, requestAngelMovePlay, tickMiguelSwordRain,
} from './angelBossTick';
import { telegraphDodge } from './botSkill';
import { ANGEL_MIGUEL_TUNING as MG_T } from './angelScript';
import { counterMoveKeyOf } from './postureChip';
import { bossLowHpCdMult } from './bossLowHpCd';
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import { minWindupMs } from './bossTelegraph';

const ARENA = 300;

/** 決まった種から出る乱数(mulberry32)。 */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe('剣雨十字: 落下点', () => {
  const center = { x: 0, y: 0 };
  const players = [
    { x: 0, y: 0 }, { x: 120, y: -40 }, { x: -230, y: 60 }, { x: 0, y: 290 }, { x: 205, y: 205 },
  ];
  it('7本・先頭2本はプレイヤーから100px以内・全部サークルの内側・剣どうしは最小間隔以上', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const player = players[seed % players.length];
      const pts = planMiguelSwordRainPoints(center, ARENA, player, seeded(seed));
      expect(pts.length).toBe(MIGUEL_SWORDRAIN_COUNT);
      for (const p of pts) {
        // 当たりの円ごとサークルの中に収まる
        expect(Math.hypot(p.x - center.x, p.y - center.y) + MIGUEL_SWORDRAIN_RADIUS).toBeLessThanOrEqual(ARENA + 1e-6);
      }
      for (let i = 0; i < MIGUEL_SWORDRAIN_NEAR_COUNT; i++) {
        expect(Math.hypot(pts[i].x - player.x, pts[i].y - player.y), `seed ${seed}`).toBeLessThanOrEqual(MIGUEL_SWORDRAIN_NEAR_RADIUS + 1e-6);
      }
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y), `seed ${seed} ${i}-${j}`).toBeGreaterThanOrEqual(MIGUEL_SWORDRAIN_MIN_SPACING);
        }
      }
    }
  });
  it('プレイヤーがサークルの外に居ても、剣はサークルの中に落ちる', () => {
    const pts = planMiguelSwordRainPoints(center, ARENA, { x: 600, y: 0 }, seeded(7));
    expect(pts.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(ARENA - MIGUEL_SWORDRAIN_RADIUS + 1e-6);
  });
  it('最小間隔は当たりの円が重ならない幅', () => {
    expect(MIGUEL_SWORDRAIN_MIN_SPACING).toBeGreaterThanOrEqual(MIGUEL_SWORDRAIN_RADIUS * 2);
  });
});

describe('剣雨十字: 落下の時刻のずらし方', () => {
  it('7本の命中は 1本目=溜め明け 〜 7本目=+1.2秒 にばらけ、順番は崩れず、等間隔でもない', () => {
    let sawUneven = false;
    for (let seed = 1; seed <= 200; seed++) {
      const t0 = 5000;
      const times = planMiguelSwordRainTimes(t0, seeded(seed));
      expect(times.length).toBe(MIGUEL_SWORDRAIN_COUNT);
      for (const t of times) expect(t.startAt).toBe(t0); // 7本とも予告は技の開始と同時に出る(掟②)
      expect(times[0].impactAt).toBe(t0 + MIGUEL_SWORDRAIN_WINDUP_MS);
      expect(times[times.length - 1].impactAt - times[0].impactAt).toBeCloseTo(MIGUEL_SWORDRAIN_SPREAD_MS, 6);
      for (let i = 1; i < times.length; i++) expect(times[i].impactAt).toBeGreaterThan(times[i - 1].impactAt);
      const gaps = times.slice(1).map((t, i) => t.impactAt - times[i].impactAt);
      if (Math.max(...gaps) - Math.min(...gaps) > 20) sawUneven = true;
    }
    expect(sawUneven).toBe(true);
  });
  it('剣の溜め(最短=1本目)は、半径の円から歩いて出られる長さ以上', () => {
    expect(MIGUEL_SWORDRAIN_WINDUP_MS).toBeGreaterThanOrEqual(minWindupMs(MIGUEL_SWORDRAIN_RADIUS));
  });
});

describe('剣雨十字: 剣ごとの予告の時刻=当たる時刻', () => {
  it('予告は溜めの開始に出て(進み0)、刺さる瞬間に消え切る(その時刻からは描かない)', () => {
    const rain = planMiguelSwordRain(1000, { x: 0, y: 0 }, ARENA, { x: 30, y: 10 }, seeded(3));
    expect(rain.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    const impacts = new Set(rain.map(sw => sw.impactAt));
    expect(impacts.size).toBe(MIGUEL_SWORDRAIN_COUNT); // 剣ごとに別の時刻(1本の予告でまとめない)
    for (const sw of rain) {
      expect(sw.impactAt - sw.startAt).toBeGreaterThanOrEqual(MIGUEL_SWORDRAIN_WINDUP_MS);
      expect(miguelSwordRainTelegraphProg(sw, sw.startAt - 1)).toBeNull();
      expect(miguelSwordRainTelegraphProg(sw, sw.startAt)).toBe(0);
      expect(miguelSwordRainTelegraphProg(sw, sw.impactAt - 1)!).toBeGreaterThan(0.99);
      expect(miguelSwordRainTelegraphProg(sw, sw.impactAt)).toBeNull();
    }
  });
});

describe('剣雨十字: 出る条件', () => {
  it('体力が最大の50%以下で、CDが明けている時だけ', () => {
    expect(miguelSwordRainReady(500, 1000, 0, 0)).toBe(true);
    expect(miguelSwordRainReady(501, 1000, 0, 0)).toBe(false);
    expect(miguelSwordRainReady(400, 1000, 999, 1000)).toBe(false);
    expect(miguelSwordRainReady(400, 1000, 1000, 1000)).toBe(true);
  });
  it('出せない時は既存の抽選と同じ結果(1バイトも変えない)', () => {
    for (const d of [100, 250, 400]) {
      for (const dash of [true, false]) {
        for (let seed = 1; seed < 40; seed++) {
          expect(pickMiguelMoveWithRain(d, dash, false, seeded(seed))).toBe(pickMiguelMove(d, dash, seeded(seed)));
        }
      }
    }
  });
});

// ---- 状態機械(angelBossTick)で確かめる ----------------------------------------------------------
const DT_MS = 1000 / 60;
const setup = (hpFrac: number) => {
  useGameStore.getState().resetGame('assault');
  const e = spawnEnemyAt('miguel', 0, -200, 0);
  e.fromEvent = true; e.dormant = false; e.fixed = false;
  e.bossState = 'chase'; e.bossPhase = 1;
  e.bossNextActionAt = 0; // すぐ抽選させる
  e.homeX = 0; e.homeY = 0;
  e.maxHealth = 100000; e.health = Math.round(100000 * hpFrac);
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], pumpkinBlasts: [], miguelSwordRain: [],
    player: { ...s.player, x: 0, y: 0, health: 99999, maxHealth: 99999 },
  }));
  const st = createAngelBossState();
  let gt = 0;
  const step = (ms = DT_MS): void => {
    gt += ms;
    useGameStore.setState({ gameTime: gt });
    runAngelBossTick(st, gt, ms / 1000, 1, NOOP_ANGEL_SFX, () => {});
  };
  const boss = () => useGameStore.getState().enemies[0];
  return { step, boss, now: () => gt };
};

describe('剣雨十字: 状態機械', () => {
  beforeEach(() => {
    clearAngelPlayback();
    vi.spyOn(Math, 'random').mockReturnValue(0.1); // 0.1 < 1/3 → 出せるなら剣雨十字 / 出せないなら弾幕(≤250px)
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('体力50%超では出ない', () => {
    const g = setup(0.51);
    g.step();
    expect(g.boss().bossState).toBe('volley-windup');
    expect(useGameStore.getState().miguelSwordRain.length).toBe(0);
  });

  it('体力50%以下: 縦払い→横払いの2段が段ごとの時刻で出て、剣7本が予約どおりの時刻に紫(弾けない)で当たる', () => {
    const g = setup(0.5);
    g.step();
    const t0 = g.now();
    const b0 = g.boss();
    expect(b0.bossState).toBe('tate-windup');
    expect(b0.mCrossCombo).toBe(true);
    expect(b0.bossStateUntil).toBe(t0 + MG_T.harai.windup); // 1段目の溜め=縦払い
    expect(b0.mSwordRainReadyAt).toBe(t0 + MIGUEL_SWORDRAIN_CD_MS);
    const rain = useGameStore.getState().miguelSwordRain.slice();
    expect(b0.mSwordRainThreats?.length).toBe(MIGUEL_SWORDRAIN_COUNT); // 回避用の写し
    expect(rain.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    for (const sw of rain) expect(sw.startAt).toBe(t0); // 予告は技の開始と同時に出る
    // 溜め中は縦払いのキー(E2)
    expect(counterMoveKeyOf(b0)).toBe('miguel-tate');

    const seen: { st: string; at: number; until?: number }[] = [{ st: 'tate-windup', at: t0, until: b0.bossStateUntil }];
    const landedAt = new Map<number, number>();
    const keyOf = (sw: { id: number }): number => sw.id;
    for (let i = 0; i < 400; i++) {
      g.step();
      const b = g.boss();
      const last = seen[seen.length - 1];
      if (b.bossState !== last.st) seen.push({ st: b.bossState ?? '', at: g.now(), until: b.bossStateUntil });
      if (b.bossState === 'harai-windup') expect(counterMoveKeyOf(b)).toBe('miguel-harai'); // 2段目の溜め=E1
      for (const sw of useGameStore.getState().miguelSwordRain) if (sw.landed && !landedAt.has(keyOf(sw))) landedAt.set(keyOf(sw), g.now());
    }
    const order = seen.map(x => x.st);
    expect(order.slice(0, 5)).toEqual(['tate-windup', 'tate', 'harai-windup', 'harai', 'harai-recover']);
    // 段ごとの時刻: 縦の判定は縦の溜め満了から、横の溜めは縦が振り切ってから=別々の時刻
    const tate = seen[1], hWind = seen[2], harai = seen[3];
    expect(tate.at).toBeGreaterThanOrEqual(t0 + MG_T.harai.windup);
    expect(tate.at - (t0 + MG_T.harai.windup)).toBeLessThan(DT_MS + 1e-6);
    expect(hWind.at).toBeGreaterThanOrEqual(tate.at + MG_T.harai.active);
    expect(hWind.until).toBe(hWind.at + MG_T.harai.windup);
    expect(harai.at).toBeGreaterThanOrEqual(hWind.at + MG_T.harai.windup);
    expect(harai.at - (hWind.at + MG_T.harai.windup)).toBeLessThan(DT_MS + 1e-6);

    // 剣: 7本とも、自分の impactAt を越えた最初のフレームに当たりを積む(予告が消え切る時刻=当たる時刻)
    expect(landedAt.size).toBe(MIGUEL_SWORDRAIN_COUNT);
    rain.forEach(sw => {
      const at = landedAt.get(keyOf(sw))!;
      expect(at).toBeGreaterThanOrEqual(sw.impactAt);
      expect(at - sw.impactAt).toBeLessThan(DT_MS + 1e-6);
    });
    const blasts = useGameStore.getState().pumpkinBlasts.filter(bl => bl.moveKey === 'miguel-swordrain');
    expect(blasts.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    for (const bl of blasts) {
      expect(bl.noParry).toBe(true); // 紫=弾けない
      expect(bl.radius).toBe(MIGUEL_SWORDRAIN_RADIUS);
      expect(bl.damage).toBe(Math.round(b0.damage * MIGUEL_SWORDRAIN_DAMAGE_MULT));
    }
  });

  it('1段目(縦払い)をカウンターされたら2段目は出ない。剣の雨はそのまま降る', () => {
    const g = setup(0.4);
    g.step();
    expect(g.boss().bossState).toBe('tate-windup');
    // 縦払いの判定が出たフレームでカウンター受付中にしておく
    while (g.boss().bossState === 'tate-windup') g.step();
    useGameStore.setState(s => ({ player: { ...s.player, counterWindowStart: 0, counterWindowEnd: Date.now() + 1e9 } }));
    const order: string[] = ['tate'];
    let afterCounterCombo: boolean | undefined;
    for (let i = 0; i < 300; i++) {
      g.step();
      const st = g.boss().bossState ?? '';
      if (st !== order[order.length - 1]) order.push(st);
      if (i === 0) {
        afterCounterCombo = g.boss().mCrossCombo;
        useGameStore.setState(s => ({ player: { ...s.player, counterWindowStart: 0, counterWindowEnd: 0 } }));
      }
    }
    const fired = useGameStore.getState().pumpkinBlasts.filter(bl => bl.moveKey === 'miguel-swordrain').length;
    // 縦払いの判定でカウンター成立 → 技は中断(跳び退き or 中立)。横払いの溜めへは進まない。
    expect(['counter-leap', 'chase']).toContain(order[1]);
    expect(afterCounterCombo).toBe(false);
    expect(fired).toBe(MIGUEL_SWORDRAIN_COUNT);
  });

  it('CD(14秒)の間は2回目が出ない', () => {
    const g = setup(0.3);
    g.step();
    const t0 = g.now();
    expect(g.boss().bossState).toBe('tate-windup');
    const starts: number[] = [];
    let prev = 'tate-windup';
    let prevRain = g.boss().mSwordRainReadyAt;
    for (let i = 0; i < Math.ceil((MIGUEL_SWORDRAIN_CD_MS + 6000) / DT_MS); i++) {
      g.step();
      const b = g.boss();
      if (b.mSwordRainReadyAt !== prevRain) { starts.push(g.now()); prevRain = b.mSwordRainReadyAt; }
      prev = b.bossState ?? prev;
    }
    void prev;
    expect(starts.length).toBeGreaterThanOrEqual(1);
    // 体力30%=ボス級の CD7割が掛かる(bossLowHpCdMult・社長指示2026-11-30)。
    expect(starts[0] - t0).toBeGreaterThanOrEqual(MIGUEL_SWORDRAIN_CD_MS * bossLowHpCdMult(g.boss()));
  });
});

describe('剣雨十字: 縦→横の2段はいつでも「十」に重なる', () => {
  beforeEach(() => {
    clearAngelPlayback();
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  // ミゲルがプレイヤーの 左・右・上・下 に居る4通り(プレイヤーは原点)。
  const sides: [string, number, number][] = [['左', -200, 0], ['右', 200, 0], ['上', 0, -200], ['下', 0, 200]];
  for (const [name, mx, my] of sides) {
    it(`ミゲルがプレイヤーの${name}: 2段目は水平・中心は1段目の中心と一致・長さは払いのまま`, () => {
      const g = setup(0.5);
      const pl = useGameStore.getState().player;
      const pcx = pl.x + pl.width / 2, pcy = pl.y + pl.height / 2;
      useGameStore.setState(s => ({
        enemies: s.enemies.map(e => ({ ...e, x: pcx + mx - e.width / 2, y: pcy + my - e.height / 2, homeX: pcx + mx, homeY: pcy + my })),
      }));
      g.step();
      expect(g.boss().bossState).toBe('tate-windup');
      expect(g.boss().mCrossCombo).toBe(true);
      let tate: { fx: number; fy: number; tx: number; ty: number } | null = null;
      let harai: { fx: number; fy: number; tx: number; ty: number } | null = null;
      for (let i = 0; i < 400 && !harai; i++) {
        // 2段目の溜めに入る前にプレイヤーを動かしても、横の中心は1段目に揃う
        if (g.boss().bossState === 'tate') useGameStore.setState(s => ({ player: { ...s.player, x: 90, y: -70 } }));
        g.step();
        const b = g.boss();
        const line = { fx: b.aiFromX!, fy: b.aiFromY!, tx: b.aiTargetX!, ty: b.aiTargetY! };
        if (b.bossState === 'tate-windup' || b.bossState === 'tate') tate = line;
        if (b.bossState === 'harai-windup') harai = line;
      }
      expect(tate).not.toBeNull();
      expect(harai).not.toBeNull();
      // 1段目=縦
      expect(tate!.fx).toBeCloseTo(tate!.tx, 6);
      // 2段目=水平・長さは払いの値
      expect(harai!.fy).toBeCloseTo(harai!.ty, 6);
      expect(Math.abs(harai!.tx - harai!.fx)).toBeCloseTo(MG_T.harai.range, 6);
      // 中心が一致
      expect((harai!.fx + harai!.tx) / 2).toBeCloseTo((tate!.fx + tate!.tx) / 2, 6);
      expect((harai!.fy + harai!.ty) / 2).toBeCloseTo((tate!.fy + tate!.ty) / 2, 6);
    });
  }

  it('通常の払い(単発の1段目)は今までどおり「ミゲルとプレイヤーを結ぶ線に直交」・中心はプレイヤー', () => {
    const g = setup(0.9); // 体力50%超=剣雨十字は出ない
    // ミゲルをプレイヤーの左に置く → 払いは縦向きになる(直交)
    const pl = useGameStore.getState().player;
    const pcx = pl.x + pl.width / 2, pcy = pl.y + pl.height / 2;
    useGameStore.setState(s => ({
      enemies: s.enemies.map(e => ({ ...e, x: pcx - 150 - e.width / 2, y: pcy - e.height / 2, homeX: pcx - 150, homeY: pcy })),
    }));
    requestAngelMovePlay('mg-harai');
    const b0 = g.boss();
    const mcx = b0.x + b0.width / 2, mcy = b0.y + b0.height / 2;
    g.step();
    const b = g.boss();
    expect(b.bossState).toBe('harai-windup');
    expect(b.mCrossCombo).toBeFalsy();
    // 中心=狙い(プレイヤー付近)。向き=ミゲル→中心の線に直交(=左に居るので縦寄り。水平固定ではない)。
    const cx = (b.aiFromX! + b.aiTargetX!) / 2, cy = (b.aiFromY! + b.aiTargetY!) / 2;
    expect(Math.hypot(cx - pcx, cy - pcy)).toBeLessThan(30);
    const dx = b.aiTargetX! - b.aiFromX!, dy = b.aiTargetY! - b.aiFromY!;
    expect((dx * (mcx - cx) + dy * (mcy - cy)) / (Math.hypot(dx, dy) * Math.hypot(mcx - cx, mcy - cy))).toBeCloseTo(0, 6);
    expect(Math.abs(dy)).toBeGreaterThan(Math.abs(dx) * 5);
    expect(Math.hypot(b.aiTargetX! - b.aiFromX!, b.aiTargetY! - b.aiFromY!)).toBeCloseTo(MG_T.harai.range, 6);
  });
});

describe('剣雨十字: 剣の雨はボスと独立に降る(store の予約)', () => {
  beforeEach(() => {
    clearAngelPlayback();
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('ミゲルが倒れて(敵の一覧から消えて)も、残りの剣は予約どおりに当たり、フェードが終わったら片付く', () => {
    const g = setup(0.4);
    g.step();
    const rain = useGameStore.getState().miguelSwordRain.slice();
    expect(rain.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    useGameStore.setState({ enemies: [] }); // 倒れた
    const lastImpact = Math.max(...rain.map(sw => sw.impactAt));
    while (g.now() < lastImpact + MIGUEL_SWORDRAIN_LINGER_MS + MIGUEL_SWORDRAIN_FADE_MS + 50) g.step();
    const blasts = useGameStore.getState().pumpkinBlasts.filter(bl => bl.moveKey === 'miguel-swordrain');
    expect(blasts.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    expect(useGameStore.getState().miguelSwordRain.length).toBe(0);
  });

  it('ボスの tick が止まっていても(拘束・ボスメーカーの停止)、時計だけで刺さる瞬間に当たる', () => {
    const g = setup(0.4);
    g.step();
    const rain = useGameStore.getState().miguelSwordRain.slice();
    // 以後はボスの tick を回さず、剣の雨の消化だけを進める(useGameLoop の停止中の経路と同じ)
    let t = g.now();
    const landedAt = new Map<number, number>();
    while (t < Math.max(...rain.map(sw => sw.impactAt)) + 40) {
      t += DT_MS;
      useGameStore.setState({ gameTime: t });
      tickMiguelSwordRain(t);
      useGameStore.getState().miguelSwordRain.forEach(sw => {
        const i = rain.findIndex(r => r.id === sw.id);
        if (sw.landed && !landedAt.has(i)) landedAt.set(i, t);
      });
    }
    expect(landedAt.size).toBe(MIGUEL_SWORDRAIN_COUNT);
    rain.forEach((sw, i) => expect(landedAt.get(i)! - sw.impactAt).toBeLessThan(DT_MS + 1e-6));
  });

  it('ボスメーカーで連打しても、溜め途中の剣は消えず追加で積む', () => {
    const g = setup(0.4);
    g.step();
    expect(useGameStore.getState().miguelSwordRain.length).toBe(MIGUEL_SWORDRAIN_COUNT);
    g.step(100);
    requestAngelMovePlay('mg-swordrain', { solo: false, loop: false });
    g.step();
    const rain = useGameStore.getState().miguelSwordRain;
    expect(rain.length).toBe(MIGUEL_SWORDRAIN_COUNT * 2);
    expect(new Set(rain.map(sw => sw.startAt)).size).toBe(2);
  });

  it('消化: 何も起きないフレームは同じ配列を返す(store を書かない)', () => {
    const rain = planMiguelSwordRain(0, { x: 0, y: 0 }, ARENA, { x: 0, y: 0 }, seeded(5))
      .map((sw, i) => ({ ...sw, id: i, enemyId: 'm', damage: 10 }));
    expect(stepMiguelSwordRain(rain, 10).next).toBe(rain);
    const r1 = stepMiguelSwordRain(rain, rain[0].impactAt);
    expect(r1.due.length).toBe(1);
    expect(r1.next[0].landed).toBe(true);
  });

  it('見た目のばらつき: 落下260〜400ms・高さ320〜560px・揺れ0.05〜0.14rad/80〜160ms・大きく傾くのは2本だけ', () => {
    for (let seed = 1; seed < 60; seed++) {
      const rain = planMiguelSwordRain(0, { x: 0, y: 0 }, ARENA, { x: 0, y: 0 }, seeded(seed));
      for (const sw of rain) {
        expect(sw.fallMs).toBeGreaterThanOrEqual(260); expect(sw.fallMs).toBeLessThanOrEqual(400);
        expect(sw.dropPx).toBeGreaterThanOrEqual(320); expect(sw.dropPx).toBeLessThanOrEqual(560);
        expect(sw.wobbleRad).toBeGreaterThanOrEqual(0.05); expect(sw.wobbleRad).toBeLessThanOrEqual(0.14);
        expect(sw.wobbleDecayMs).toBeGreaterThanOrEqual(80); expect(sw.wobbleDecayMs).toBeLessThanOrEqual(160);
        expect(sw.radius).toBe(MIGUEL_SWORDRAIN_RADIUS);
      }
      expect(rain.filter(sw => Math.abs(sw.tilt) > 0.16 + 1e-9).length).toBe(MIGUEL_SWORDRAIN_BIG_TILT_COUNT);
    }
  });

  it('ボット・守護霊の回避: まだ刺さっていない剣の円から逃げる向きが出る', () => {
    const g = setup(0.4);
    g.step();
    const b = g.boss();
    const sw = useGameStore.getState().miguelSwordRain[0];
    // 剣の中心の少し右に立つ → 右へ逃げる
    const threats = telegraphDodge(sw.x + 5, sw.y, { ...b, bossState: 'chase', aiFromX: undefined, aiTargetX: undefined });
    expect(threats.some(t => t.ux > 0.9)).toBe(true);
  });
});
