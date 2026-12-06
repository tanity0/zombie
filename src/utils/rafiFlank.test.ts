// ★ラフィの挟み斬り(rf-flank)。社長指示「高速でプレイヤーの後ろにジャンプし、骨の切り裂き、さらに反対にジャンプ、骨の切り裂き」
// +「HP半分以下になると、ジャンプ後に3発目少しディレイの掛かる骨の切り裂きが追加」。
//
// ここで機械化していること:
//  ① 跳ぶ先(後ろ・反対側・帯とサークルの中)= 純関数
//  ② 段ごとの赤い予告の「出る=溜め開始」「消え切る=当たる」(描画が読む rafiSweepTelegraphProg と、tick が積む判定の時刻)
//  ③ 体力50%超は2回で終わり、50%以下は3回目(溜め+300ms)が出る
//  ④ 抽選の重み・CD、counterMoveKeyOf(切り裂きの溜め=E9のキー・跳び=台帳の技なし)
import { describe, it, expect } from 'vitest';
import {
  rafiFlankFacing, rafiFlankBehindPoint, rafiFlankMirrorPoint, rafiFlankClampLanding, rafiFlankPickLanding,
  rafiFlankSlashCount, rafiFlankSlashWindupMs, rafiSweepTelegraphProg,
  rafiMoveWeight, pickRafiMove, RAFI_MOVE_WEIGHTS,
} from './rafiScript';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, requestAngelMovePlay, clearAngelPlayback, type AngelSfx,
} from './angelBossTick';
import { ANGEL_RAFI_TUNING as RF_T } from './angelScript';
import { counterMoveKeyOf, counterMoveRowOf } from './postureChip';
import { isBodySlamNow } from './enemyBite';
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import type { Enemy } from '../types/game';

describe('挟み斬り: 跳ぶ先(純関数)', () => {
  it('向き=移動の向き。止まっていれば照準の向き。どちらも無ければ null', () => {
    expect(rafiFlankFacing({ vx: 100, vy: 0, aimX: 0, aimY: 1 })).toEqual({ x: 1, y: 0 });
    expect(rafiFlankFacing({ vx: 0, vy: 0, aimX: 0, aimY: -0.5 })).toEqual({ x: 0, y: -1 });
    expect(rafiFlankFacing({ vx: 0, vy: 0, aimX: 0, aimY: 0 })).toBeNull();
  });
  it('1回目=プレイヤーの後ろ(向きの反対側)へ dist', () => {
    const p = rafiFlankBehindPoint({ x: 10, y: 20 }, { x: 1, y: 0 }, { x: 500, y: 500 }, 110);
    expect(p.x).toBeCloseTo(-100); expect(p.y).toBeCloseTo(20);
  });
  it('向きが無い時は、ラフィから見てプレイヤーの向こう側', () => {
    const p = rafiFlankBehindPoint({ x: 0, y: 0 }, null, { x: 0, y: -200 }, 110);
    expect(p.x).toBeCloseTo(0); expect(p.y).toBeCloseTo(110);
  });
  it('2回目=1回目の着地点の、プレイヤーを中心にした点対称', () => {
    expect(rafiFlankMirrorPoint({ x: 10, y: 20 }, { x: -100, y: 20 })).toEqual({ x: 120, y: 20 });
  });
  it('着地点は拘束サークルと行ける帯の両方の中(収まらなければ一番近い点)', () => {
    const arena = { cx: 0, cy: 0, maxR: 200 };
    // 帯: y は −50..50 に限る
    const band = (q: { x: number; y: number }) => ({ x: q.x, y: Math.max(-50, Math.min(50, q.y)) });
    const a = rafiFlankClampLanding({ x: 400, y: 0 }, arena, band);
    expect(a.x).toBeCloseTo(200); expect(a.y).toBeCloseTo(0);
    const b = rafiFlankClampLanding({ x: 0, y: 300 }, arena, band);
    expect(b.y).toBeCloseTo(50);
    const c = rafiFlankClampLanding({ x: 300, y: 300 }, arena, band);
    expect(Math.hypot(c.x, c.y)).toBeLessThanOrEqual(200 + 1e-6);
    expect(Math.abs(c.y)).toBeLessThanOrEqual(50 + 1e-6);
    // 中にある点は動かさない
    expect(rafiFlankClampLanding({ x: 30, y: 10 }, arena, band)).toEqual({ x: 30, y: 10 });
  });
  it('★縁を背にした時: 2点がプレイヤーを挟み(内積が負)、どちらもプレイヤーに重ならず、円と帯の中', () => {
    const arena = { cx: 0, cy: 0, maxR: 265 }; // = GATE_ARENA_RADIUS 300 − 縁のマージン20 − ラフィの高さ/2
    const D = RF_T.flank.landDistPx;
    const clamps: Array<(q: { x: number; y: number }) => { x: number; y: number }> = [
      (q) => q,
      (q) => ({ x: q.x, y: Math.max(-140, Math.min(140, q.y)) }), // 上下の狭い帯
    ];
    for (const clamp of clamps) {
      for (let deg = 0; deg < 360; deg += 15) {
        for (const r of [230, 265, 300]) { // プレイヤーの拘束サークルは300(ラフィの円より外まで行ける)
          const a = deg * Math.PI / 180;
          const P = clamp({ x: Math.cos(a) * r, y: Math.sin(a) * r });
          const out = { x: Math.cos(a), y: Math.sin(a) }; // 縁を背に=後ろ(着地の向き)が外向き
          const p1 = rafiFlankPickLanding(P, out, D, arena, clamp);
          const p2 = rafiFlankPickLanding(P, { x: P.x - p1.x, y: P.y - p1.y }, D, arena, clamp);
          const v1 = { x: p1.x - P.x, y: p1.y - P.y }, v2 = { x: p2.x - P.x, y: p2.y - P.y };
          const tag = `deg=${deg} r=${r}`;
          // 挟む: サークルの縁を背にした時は必ず。帯の端とサークルの縁の両方に追い詰められた角(プレイヤーが帯で押し戻された)は
          // 収まる向きが90°未満しか残らないことがある=挟めない(重ならない・中に収まる、だけは守る)。
          const cornered = Math.abs(clamp(P).y - Math.sin(a) * r) > 1e-6;
          if (!cornered) expect(v1.x * v2.x + v1.y * v2.y, tag).toBeLessThan(0);
          // 重ならない: ラフィの幅60/2+プレイヤーの幅の半分を十分超える
          expect(Math.hypot(v1.x, v1.y), tag).toBeGreaterThan(60);
          expect(Math.hypot(v2.x, v2.y), tag).toBeGreaterThan(60);
          for (const q of [p1, p2]) {
            expect(Math.hypot(q.x, q.y), tag).toBeLessThanOrEqual(arena.maxR + 1e-6);
            const c = clamp(q); expect(Math.abs(c.y - q.y), tag).toBeLessThan(0.5);
          }
        }
      }
    }
  });
  it('縁でない時は、着地の向きを回さない(元の「後ろ」へ dist)', () => {
    const p = rafiFlankPickLanding({ x: 0, y: 0 }, { x: -1, y: 0 }, 110, { cx: 0, cy: 0, maxR: 265 }, q => q);
    expect(p.x).toBeCloseTo(-110); expect(p.y).toBeCloseTo(0);
  });
  it('縁を背にした時は、円に収まる向きのうち元の「後ろ」に一番近い向きへ回す', () => {
    const P = { x: 260, y: 0 };
    const p = rafiFlankPickLanding(P, { x: 1, y: 0 }, 110, { cx: 0, cy: 0, maxR: 265 }, q => q);
    expect(Math.hypot(p.x - P.x, p.y - P.y)).toBeGreaterThanOrEqual(110 * 0.75);
    // 回した角度は、少し手前の角度(5°刻み1つ前)ではまだ足りない=一番近い
    const ang = Math.abs(Math.atan2(p.y - P.y, p.x - P.x));
    const prev = ang - Math.PI / 36;
    const q = { x: P.x + Math.cos(prev) * 110 * 0.75, y: P.y + Math.sin(prev) * 110 * 0.75 };
    expect(Math.hypot(q.x, q.y)).toBeGreaterThan(265);
  });
  it('段数: 体力50%超=2回 / 50%以下=3回。3回目だけ溜めが +300ms', () => {
    expect(rafiFlankSlashCount(0.51, RF_T.flank.thirdHpFrac)).toBe(2);
    expect(rafiFlankSlashCount(0.5, RF_T.flank.thirdHpFrac)).toBe(3);
    expect(RF_T.flank.thirdExtraWindupMs).toBe(300);
    expect(rafiFlankSlashWindupMs(1, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs)).toBe(RF_T.sweep.windup);
    expect(rafiFlankSlashWindupMs(2, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs)).toBe(RF_T.sweep.windup);
    expect(rafiFlankSlashWindupMs(3, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs)).toBe(RF_T.sweep.windup + 300);
  });
  it('着地距離は薙ぎの帯の長さより内(着地してすぐ振れば届く)', () => {
    expect(RF_T.flank.landDistPx).toBeLessThan(RF_T.sweep.range);
  });
});

describe('挟み斬り: 抽選', () => {
  it('全ゾーンで出る(密着40・近70・中60・遠30)。体力100%(Phase1)から出る', () => {
    expect(RAFI_MOVE_WEIGHTS.flank).toEqual({ melee: 40, near: 70, mid: 60, far: 30 });
    expect(rafiMoveWeight('flank', 60, 1)).toBe(40);
    expect(rafiMoveWeight('flank', 200, 1)).toBe(70);
    expect(rafiMoveWeight('flank', 450, 1)).toBe(60);
    expect(rafiMoveWeight('flank', 900, 1)).toBe(30);
  });
  it('CD は8秒。CD中は選ばない', () => {
    expect(RF_T.flank.cdMs).toBe(8000);
    for (let i = 0; i < 300; i++) expect(pickRafiMove(200, 1, true, Math.random, false)).not.toBe('flank');
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(pickRafiMove(200, 1, true, Math.random, true) ?? '');
    expect(seen.has('flank')).toBe(true);
  });
});

// ---- tick を実際に回す(angelPlayback.test.ts と同じ盤面) ---------------------------------------
const STEP = 10; // ms(溜めの尺の約数=判定の時刻にフレームがちょうど乗る)
const setup = (hpFrac: number, playerV: { vx: number; vy: number } = { vx: 100, vy: 0 }, sfx: AngelSfx = NOOP_ANGEL_SFX) => {
  clearAngelPlayback();
  useGameStore.getState().resetGame('assault');
  const e = spawnEnemyAt('rafi', 0, -150, 0);
  e.fromEvent = true; e.dormant = false; e.fixed = false;
  e.bossState = 'chase'; e.bossPhase = 1;
  e.bossNextActionAt = Number.MAX_SAFE_INTEGER;
  e.homeX = 0; e.homeY = 0;
  e.maxHealth = 10000; e.health = Math.round(10000 * hpFrac);
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [],
    player: { ...s.player, x: -s.player.width / 2, y: -s.player.height / 2, vx: playerV.vx, vy: playerV.vy, aimX: 0, aimY: 0, health: 9999, maxHealth: 9999 },
  }));
  const st = createAngelBossState();
  let gt = 1000;
  const rafi = (): Enemy => useGameStore.getState().enemies[0];
  const step = (): void => {
    gt += STEP;
    useGameStore.setState({ gameTime: gt });
    runAngelBossTick(st, gt, STEP / 1000, 1, sfx, () => {});
  };
  return { step, rafi, now: () => gt };
};

interface SlashRec { step: number; windupStart: number; until: number; hitAt: number | null; from: { x: number; y: number } }
/** 挟み斬りを最後まで回し、段ごとの「溜めの開始」「判定が積まれた時刻」と途中の州を記録する。 */
const runFlank = (hpFrac: number, sfx: AngelSfx = NOOP_ANGEL_SFX) => {
  const h = setup(hpFrac, undefined, sfx);
  requestAngelMovePlay('rf-flank', { solo: true });
  const slashes: SlashRec[] = [];
  const takeoffs: { x: number; y: number }[] = [];
  const states: string[] = [];
  const keysByState = new Map<string, Set<string | null>>();
  let prevSt = 'chase';
  let prevBlasts = 0;
  for (let i = 0; i < 1000; i++) {
    h.step();
    const r = h.rafi();
    const st = r.bossState ?? 'chase';
    if (st !== prevSt) {
      states.push(st);
      if (st === 'flank-takeoff') takeoffs.push({ x: r.aiTargetX ?? NaN, y: r.aiTargetY ?? NaN });
      if (st === 'sweep-windup') {
        slashes.push({ step: r.rFlankStep ?? 0, windupStart: h.now(), until: r.bossStateUntil ?? NaN, hitAt: null, from: { x: r.aiFromX ?? NaN, y: r.aiFromY ?? NaN } });
      }
    }
    const k = counterMoveKeyOf(r);
    if (!keysByState.has(st)) keysByState.set(st, new Set());
    keysByState.get(st)!.add(k);
    const nb = useGameStore.getState().pumpkinBlasts.length;
    if (nb > prevBlasts && slashes.length > 0) slashes[slashes.length - 1].hitAt = h.now();
    prevBlasts = nb;
    prevSt = st;
    if (st === 'chase' && i > 5) break;
  }
  return { slashes, takeoffs, states, keysByState, rafi: h.rafi(), now: h.now() };
};

describe('挟み斬り: 状態機械(tick)', () => {
  it('体力50%超: 後ろへ跳ぶ→切り裂き→反対側へ跳ぶ→切り裂き、で終わる(2回)', () => {
    const r = runFlank(0.9);
    expect(r.slashes.map(s => s.step)).toEqual([1, 2]);
    expect(r.states).toEqual([
      'flank-takeoff', 'flank-hop', 'sweep-windup', 'sweep',
      'flank-takeoff', 'flank-hop', 'sweep-windup', 'sweep', 'sweep-recover', 'chase',
    ]);
    // 1回目=プレイヤー(0,0)の後ろ。プレイヤーは右(+x)へ動いている=後ろは左(−x)。
    expect(r.takeoffs[0].x).toBeCloseTo(-RF_T.flank.landDistPx, 0);
    expect(r.takeoffs[0].y).toBeCloseTo(0, 0);
    // 2回目=プレイヤーを中心にした点対称=前(+x)
    expect(r.takeoffs[1].x).toBeCloseTo(RF_T.flank.landDistPx, 0);
    expect(r.takeoffs[1].y).toBeCloseTo(0, 0);
    // 切り裂きは着地点から出る
    expect(r.slashes[0].from.x).toBeCloseTo(r.takeoffs[0].x, 0);
    expect(r.slashes[1].from.x).toBeCloseTo(r.takeoffs[1].x, 0);
    // 2つの当たりは別々(段ごとに1つずつ判定が積まれる)
    expect(r.slashes.every(s => s.hitAt !== null)).toBe(true);
    expect(r.rafi.rFlankStep ?? 0).toBe(0);
  });

  it('体力50%以下: 2回目の後、同じ場所から3回目が少し遅れて来る(溜め+300ms)', () => {
    const r = runFlank(0.4);
    expect(r.slashes.map(s => s.step)).toEqual([1, 2, 3]);
    expect(r.states).toEqual([
      'flank-takeoff', 'flank-hop', 'sweep-windup', 'sweep',
      'flank-takeoff', 'flank-hop', 'sweep-windup', 'sweep',
      'flank-pause', 'sweep-windup', 'sweep', 'sweep-recover', 'chase',
    ]);
    const [, s2, s3] = r.slashes;
    expect(s3.from.x).toBeCloseTo(s2.from.x, 6); expect(s3.from.y).toBeCloseTo(s2.from.y, 6); // 同じ場所
    expect(s2.until - s2.windupStart).toBe(RF_T.sweep.windup);
    expect(s3.until - s3.windupStart).toBe(RF_T.sweep.windup + 300);
  });

  it('★段ごとの赤い予告: 出る=溜めの開始(進み0)/消え切る=判定が積まれた時刻(進み1)。1msもズレない', () => {
    for (const hp of [0.9, 0.4]) {
      const r = runFlank(hp);
      for (const s of r.slashes) {
        const windupMs = rafiFlankSlashWindupMs(s.step, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs);
        expect(s.until - s.windupStart, `step${s.step}`).toBe(windupMs);
        expect(rafiSweepTelegraphProg(s.until, s.windupStart, windupMs), `step${s.step} 出る`).toBe(0);
        expect(s.hitAt, `step${s.step} 当たる`).toBe(s.until);
        expect(rafiSweepTelegraphProg(s.until, s.hitAt!, windupMs), `step${s.step} 消え切る`).toBe(1);
        expect(rafiSweepTelegraphProg(s.until, s.hitAt! - 1, windupMs), `step${s.step} 当たる1ms前はまだ赤`).toBeLessThan(1);
      }
    }
  });

  it('3回目の流星は溜めが長いぶんゆっくり流れる(同じ経過時間で進みが小さい)', () => {
    const w1 = rafiFlankSlashWindupMs(1, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs);
    const w3 = rafiFlankSlashWindupMs(3, RF_T.sweep.windup, RF_T.flank.thirdExtraWindupMs);
    expect(rafiSweepTelegraphProg(500 + w3, 500 + 400, w3)).toBeLessThan(rafiSweepTelegraphProg(500 + w1, 500 + 400, w1));
  });

  it('体勢: 切り裂きの溜め・振りは E9(薙ぎ・重み2)のキー/跳び・踏み切り・間は台帳の技を返さない', () => {
    const r = runFlank(0.4);
    expect([...r.keysByState.get('sweep-windup')!]).toEqual(['rafi-sweep']);
    expect([...r.keysByState.get('sweep')!]).toEqual(['rafi-sweep']);
    expect(counterMoveRowOf('rafi-sweep')).toMatchObject({ id: 'E9', weight: 2 });
    for (const st of ['flank-takeoff', 'flank-hop', 'flank-pause']) {
      expect([...r.keysByState.get(st)!], st).toEqual([null]);
    }
  });

  it('音: 1回目の頭は等倍の予告SE、2回目の踏み切りと3回目の溜めの頭は0.7。跳んだ着地ごとに着地SE', () => {
    const alerts: (number | undefined)[] = []; let lands = 0;
    const sfx: AngelSfx = { ...NOOP_ANGEL_SFX, alert: (g?: number) => { alerts.push(g); }, land: () => { lands++; } };
    runFlank(0.4, sfx);
    expect(alerts).toEqual([undefined, 0.7, 0.7]);
    expect(lands).toBe(2); // 3回目は跳ばない=着地なし
    alerts.length = 0; lands = 0;
    runFlank(0.9, sfx);
    expect(alerts).toEqual([undefined, 0.7]);
    expect(lands).toBe(2);
  });

  it('宙(flank-hop)は体当たり扱いの入口に入らない', () => {
    expect(isBodySlamNow({ type: 'rafi', bossState: 'flank-hop', aiPhase: undefined, aiPhaseUntil: undefined, biteAt: undefined }, 0)).toBe(false);
  });

  it('終わったら挟み斬りのCD(12秒)が掛かる/薙ぎのCDは触らない', () => {
    const r = runFlank(0.9);
    expect(r.rafi.rFlankReadyAt ?? 0).toBeGreaterThanOrEqual(r.now + RF_T.flank.cdMs - STEP * 2);
    expect(r.rafi.rSweepReadyAt ?? 0).toBe(0);
  });

  it('着地点は拘束サークルの中(プレイヤーがサークルの縁で外を向いていても外へ跳び出さない)', () => {
    const h = setup(0.9, { vx: -100, vy: 0 }); // 左向き=後ろは右
    // プレイヤーをサークルの右の縁へ
    useGameStore.setState(s => ({ player: { ...s.player, x: 280 - s.player.width / 2 } }));
    requestAngelMovePlay('rf-flank', { solo: true });
    h.step();
    const r = h.rafi();
    expect(r.bossState).toBe('flank-takeoff');
    const maxR = 300; // GATE_ARENA_RADIUS(マージン込みの実効半径はこれより内)
    expect(Math.hypot(r.aiTargetX ?? 0, r.aiTargetY ?? 0)).toBeLessThan(maxR);
  });
});
