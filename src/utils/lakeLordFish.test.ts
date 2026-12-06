import { describe, it, expect } from 'vitest';
import {
  lakeFishStageAt, lakeFishLiftPx, lakeFishSurf, lakeFishTilt, lakeFishThrash, lakeFishTension, lakeFishBow, lakeFishPlayerPose,
  lakeFishSlamDamage, lakeFishCanStart, lakeHurricaneCatches, noteLakeLordFishHook, takeLakeLordFishHook, lakeFishFrame,
  LAKE_FISH_DIVE_MS, LAKE_FISH_TUG_MS, LAKE_FISH_HOIST_MS, LAKE_FISH_HANG_MS, LAKE_FISH_FALL_MS, LAKE_FISH_TOTAL_MS,
  LAKE_FISH_LIFT_PX, LAKE_FISH_SLAM_HP_RATIO, LAKE_FISH_TILT_UP,
  lakeFishSlamSurf, lakeFishSwimRot, lakeFishNearZoomMag, LAKE_FISH_NEAR_ZOOM, lakeFishRodSway, lakeFishRodAngles, LAKE_FISH_ROD_SWAY_MAX_PX, LAKE_FISH_PLAYER_LEAD_MS, LAKE_FISH_END_DECAY_MS, LAKE_FISH_BOUNCE_MS,
} from './lakeLordFish';
import { lakeLordHidden, lakeLordSplashOnPhase, lakeLordSplashOnFishStage, lakeLordStandAlpha, lakeLordLook, lakeTween } from './lakeLordScript';
import type { LakeLordFields } from './lakeLordTypes';
import { BRAWLER_TECH_NAMES } from '../data/brawlerTechNames';

const HOIST_AT = LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS;
const HANG_AT = HOIST_AT + LAKE_FISH_HOIST_MS;
const FALL_AT = HANG_AT + LAKE_FISH_HANG_MS;

describe('湖の主の鞭の釣り上げ(research/LAKE_LORD.md §9-1)', () => {
  it('段の並びと合計(約2.3秒)', () => {
    expect(LAKE_FISH_TOTAL_MS).toBe(LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS + LAKE_FISH_HOIST_MS + LAKE_FISH_HANG_MS + LAKE_FISH_FALL_MS);
    expect(LAKE_FISH_TOTAL_MS).toBeGreaterThanOrEqual(2200);
    expect(LAKE_FISH_TOTAL_MS).toBeLessThanOrEqual(2400);
    expect(lakeFishStageAt(0).stage).toBe('dive');
    expect(lakeFishStageAt(LAKE_FISH_DIVE_MS).stage).toBe('tug');
    expect(lakeFishStageAt(HOIST_AT).stage).toBe('hoist');
    expect(lakeFishStageAt(HANG_AT).stage).toBe('hang');
    expect(lakeFishStageAt(FALL_AT).stage).toBe('fall');
    expect(lakeFishStageAt(LAKE_FISH_TOTAL_MS).stage).toBe('done');
  });

  it('吊り上げ: 水面から上がって頂点で止まり、加速して水面へ落ちる(慣性)', () => {
    expect(lakeFishLiftPx(HOIST_AT - 1)).toBe(0);
    expect(lakeFishLiftPx(HANG_AT)).toBeCloseTo(LAKE_FISH_LIFT_PX, 5);
    // 上りは減速: 前半の上がりの方が後半より大きい
    const q = LAKE_FISH_HOIST_MS / 4;
    expect(lakeFishLiftPx(HOIST_AT + q) - lakeFishLiftPx(HOIST_AT)).toBeGreaterThan(lakeFishLiftPx(HANG_AT) - lakeFishLiftPx(HANG_AT - q));
    // 落ちは加速: 後半の下がりの方が前半より大きい
    const f = LAKE_FISH_FALL_MS / 4;
    const early = lakeFishLiftPx(FALL_AT) - lakeFishLiftPx(FALL_AT + f);
    const late = lakeFishLiftPx(FALL_AT + LAKE_FISH_FALL_MS - f) - lakeFishLiftPx(FALL_AT + LAKE_FISH_FALL_MS - 0.001);
    expect(late).toBeGreaterThan(early);
    expect(lakeFishLiftPx(LAKE_FISH_TOTAL_MS)).toBe(0);
  });

  it('浮上の量: 潜って水の下で引っ張り合い、振り上げで水面を割る', () => {
    expect(lakeFishSurf(0)).toBe(1);
    expect(lakeFishSurf(LAKE_FISH_DIVE_MS - 0.001)).toBeLessThan(0.01);
    expect(lakeFishSurf(LAKE_FISH_DIVE_MS + 300)).toBe(0);
    expect(lakeFishSurf(HOIST_AT + LAKE_FISH_HOIST_MS * 0.4)).toBe(1);
    expect(lakeFishSurf(0, 0.6)).toBeCloseTo(0.6, 5); // 浮上の途中から始めても位置が飛ばない
  });

  it('傾き: 持ち上げより遅れて頭が上がり(余韻)、頂点の前後で揺れ、落ちる間に頭から水へ', () => {
    // 振り上げの頭では持ち上げが先に進み、傾きはまだ小さい(遅れて付いてくる)。
    expect(lakeFishLiftPx(HOIST_AT + 100) / LAKE_FISH_LIFT_PX).toBeGreaterThan(lakeFishTilt(HOIST_AT + 100) / LAKE_FISH_TILT_UP + 0.3);
    expect(lakeFishTilt(HANG_AT + 60)).toBeGreaterThan(LAKE_FISH_TILT_UP * 0.8);
    expect(lakeFishTilt(LAKE_FISH_TOTAL_MS - 1)).toBeLessThan(0);
    expect(lakeFishTilt(0, 0.3)).toBeCloseTo(0.3, 5);
  });

  it('暴れ: 引っ張り合いの間だけ・出だしは0・終わりに向けて振れ幅が増える(凪を作らない)', () => {
    expect(lakeFishThrash(LAKE_FISH_DIVE_MS)).toEqual({ x: 0, y: 0 });
    const amp = (a: number, b: number) => { let m = 0; for (let t = a; t < b; t += 5) m = Math.max(m, Math.abs(lakeFishThrash(t).x)); return m; };
    const third = LAKE_FISH_TUG_MS / 3;
    expect(amp(HOIST_AT - third, HOIST_AT)).toBeGreaterThan(amp(LAKE_FISH_DIVE_MS + third * 0.5, LAKE_FISH_DIVE_MS + third * 1.5));
    expect(amp(HOIST_AT - third, HOIST_AT)).toBeGreaterThan(20);
    expect(lakeFishThrash(HANG_AT)).toEqual({ x: 0, y: 0 });
  });

  it('鞭の張り: 引っ張り合いで張る/緩むを繰り返し、振り上げ以降は張り切る', () => {
    let lo = 1, hi = 0;
    for (let t = LAKE_FISH_DIVE_MS; t < HOIST_AT; t += 10) { const k = lakeFishTension(t); lo = Math.min(lo, k); hi = Math.max(hi, k); }
    expect(hi - lo).toBeGreaterThan(0.6);
    expect(lakeFishTension(HANG_AT)).toBe(1);
    expect(lakeFishBow(HANG_AT)).toBeLessThan(lakeFishBow(LAKE_FISH_DIVE_MS + 10));
  });

  it('プレイヤーの絵: 引っ張り合いで前へ引かれ沈む・予備動作で後ろへ・主より先に振り上げ/振り下ろし・終わった後は減衰して戻る', () => {
    let fwd = 0;
    for (let t = LAKE_FISH_DIVE_MS; t < HOIST_AT - 300; t += 10) fwd = Math.max(fwd, lakeFishPlayerPose(t).dx);
    expect(fwd).toBeGreaterThan(12);
    expect(lakeFishPlayerPose(LAKE_FISH_DIVE_MS + 300).pose).toBe('ready');
    // 予備動作: 振り上げの直前は後ろへ沈む。
    const pre = lakeFishPlayerPose(HOIST_AT - LAKE_FISH_PLAYER_LEAD_MS - 1);
    expect(pre.dx).toBeLessThan(0); expect(pre.dy).toBeGreaterThan(0);
    // 主より先に振り上げる(主の持ち上げが0の時点で手元はもう上がり始めている)。
    expect(lakeFishLiftPx(HOIST_AT - 1)).toBe(0);
    expect(lakeFishPlayerPose(HOIST_AT - 1).raise).toBeGreaterThan(0);
    expect(lakeFishPlayerPose(HOIST_AT - 1).pose).toBe('swing');
    expect(lakeFishPlayerPose(HANG_AT).raise).toBeGreaterThan(0.95);
    expect(lakeFishPlayerPose(FALL_AT).pose).toBe('ready'); // 振り下ろしも先に始まる
    // 終わった後: 0へ飛ばずに減衰して戻る。
    const end0 = lakeFishPlayerPose(LAKE_FISH_TOTAL_MS - 1).dx;
    const end1 = lakeFishPlayerPose(LAKE_FISH_TOTAL_MS + LAKE_FISH_END_DECAY_MS * 0.3).dx;
    expect(end1).toBeGreaterThan(0); expect(end1).toBeLessThan(end0);
    expect(lakeFishPlayerPose(LAKE_FISH_TOTAL_MS + LAKE_FISH_END_DECAY_MS)).toEqual({ dx: 0, dy: 0, raise: 0, pose: null });
  });

  it('叩きつけの後の弾み: 浮上の量 1→約0.4→1 を減衰つき', () => {
    let lo = 1;
    for (let t = 0; t < 240; t += 5) lo = Math.min(lo, lakeFishSlamSurf(t));
    expect(lo).toBeGreaterThan(0.3); expect(lo).toBeLessThan(0.5);
    let lo2 = 1;
    for (let t = 240; t < 480; t += 5) lo2 = Math.min(lo2, lakeFishSlamSurf(t));
    expect(lo2).toBeGreaterThan(lo); expect(lo2).toBeLessThan(0.95);
    expect(lakeFishSlamSurf(LAKE_FISH_BOUNCE_MS)).toBe(1);
  });

  it('水の下の姿は暴れる向きへ倒れる(上限つき)', () => {
    let maxR = 0;
    for (let t = LAKE_FISH_DIVE_MS; t < HOIST_AT; t += 5) maxR = Math.max(maxR, Math.abs(lakeFishSwimRot(t)));
    expect(maxR).toBeGreaterThan(0.1); expect(maxR).toBeLessThanOrEqual(0.35);
    expect(lakeFishSwimRot(HANG_AT)).toBe(0);
  });

  it('技名は「一本釣り」(上向きの印)', () => {
    expect(BRAWLER_TECH_NAMES['tech:whipfish']).toEqual({ name: '一本釣り', dir: 'up' });
  });

  it('叩きつけ=最大体力の8%', () => {
    expect(LAKE_FISH_SLAM_HP_RATIO).toBe(0.08);
    expect(lakeFishSlamDamage(10000)).toBeCloseTo(800, 5);
  });

  it('1回の気絶につき1回・水上の本体だけ・釣っている最中は重ねない', () => {
    expect(lakeFishCanStart(true, false, null, 100)).toBe(true);
    expect(lakeFishCanStart(true, false, 100, 100)).toBe(false);
    expect(lakeFishCanStart(true, false, 100, 200)).toBe(true);
    expect(lakeFishCanStart(false, false, null, 100)).toBe(false);
    expect(lakeFishCanStart(true, true, null, 100)).toBe(false);
  });

  it('受け口は取ったら空になる', () => {
    noteLakeLordFishHook('a', 5);
    expect(takeLakeLordFishHook()).toEqual({ id: 'a', key: 5 });
    expect(takeLakeLordFishHook()).toBeNull();
  });

  it('釣り上げの間は判定を持たない・しぶきは潜る/叩きつけ/振り上げで出る', () => {
    expect(lakeLordHidden('fish')).toBe(true);
    expect(lakeLordSplashOnPhase('stun', 'fish')).toBe('dive');
    expect(lakeLordSplashOnPhase('fish', 'stun')).toBe('rise-big');
    expect(lakeLordSplashOnFishStage(HOIST_AT - 10, HOIST_AT + 5)).toBe('rise-big');
    expect(lakeLordSplashOnFishStage(HOIST_AT + 5, HOIST_AT + 20)).toBeNull();
    expect(lakeLordSplashOnFishStage(null, HOIST_AT + 5)).toBeNull();
  });

  it('立ち絵: 吊り上げの間は見え、持ち上げは描画の浮き(bobPx)に乗る・コマは技の絵', () => {
    const fields = (gt: number, fishAt: number): LakeLordFields => ({
      phase: 'fish', at: fishAt, fishAt, surf: lakeTween(lakeFishSurf(gt - fishAt), lakeFishSurf(gt - fishAt), gt, 0), tilt: lakeTween(0, 0, gt, 0),
      tentacles: [], hitTentacle: 0,
    });
    const gt = 10000 + HANG_AT;
    const ll = fields(gt, 10000);
    expect(lakeLordStandAlpha(ll, gt)).toBe(1);
    expect(lakeLordLook(ll, gt).bobPx).toBeCloseTo(LAKE_FISH_LIFT_PX, 5);
    expect(lakeLordLook(ll, gt).frame).toBe(lakeFishFrame(HANG_AT));
    const gt2 = 10000 + LAKE_FISH_DIVE_MS + 300;
    expect(lakeLordStandAlpha(fields(gt2, 10000), gt2)).toBe(0); // 引っ張り合い=水の下(泳ぐ影)
  });
});

describe('引っ張り合いの寄りの量(監査 N1)', () => {
  const W = 430;
  const fits = (m: number, a: number, b: number) => {
    const c = W / 2, t = (a + b) / 2, z = 1 + m, lim = (1 - 1 / z) * c;
    const pan = Math.max(-lim, Math.min(lim, c - (c + (t - c) * z)));
    return [a, b].every(x => { const f = c + (x - c) * z + pan; return f >= W * 0.2 - 1e-6 && f <= W * 0.8 + 1e-6; });
  };
  it('近い二人は上限まで寄る・離れた二人は収まる所までしか寄らない・収まらなければ寄らない', () => {
    expect(lakeFishNearZoomMag(W, 190, 240)).toBeCloseTo(LAKE_FISH_NEAR_ZOOM.mag, 5);
    const m = lakeFishNearZoomMag(W, 90, 340);
    expect(m).toBeGreaterThan(0); expect(m).toBeLessThan(LAKE_FISH_NEAR_ZOOM.mag); expect(fits(m, 90, 340)).toBe(true);
    expect(lakeFishNearZoomMag(W, 20, 410)).toBe(0);
    for (const [a, b] of [[150, 280], [100, 200], [250, 330]] as const) { const q = lakeFishNearZoomMag(W, a, b); if (q > 0) expect(fits(q, a, b)).toBe(true); }
  });
});

describe('引っ張り合いで竿が左右へ振られる(社長指示2026-12-05)', () => {
  it('引っ張り合いの間だけ・大きく(十数px以上)・上限つき・振り上げの直前で戻し切る', () => {
    expect(lakeFishRodSway(LAKE_FISH_DIVE_MS - 1)).toEqual({ x: 0, y: 0 });
    expect(lakeFishRodSway(LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS + 10)).toEqual({ x: 0, y: 0 });
    let mx = 0;
    for (let t = LAKE_FISH_DIVE_MS; t < LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS; t += 10) mx = Math.max(mx, Math.hypot(lakeFishRodSway(t).x, lakeFishRodSway(t).y));
    expect(mx).toBeGreaterThan(12);
    expect(mx).toBeLessThanOrEqual(LAKE_FISH_ROD_SWAY_MAX_PX + 1e-9);
    expect(Math.abs(lakeFishRodSway(LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS - 1).x)).toBeLessThan(1);
  });
  it('主が走った側へ引かれる(少し前の一点の振れと同じ側が多い)', () => {
    let same = 0, n = 0;
    for (let t = LAKE_FISH_DIVE_MS + 200; t < LAKE_FISH_DIVE_MS + LAKE_FISH_TUG_MS - 150; t += 10) {
      const d = lakeFishThrash(t - 30).x; // 少し前の一点の振れ
      const sw = lakeFishRodSway(t).x;
      if (Math.abs(d) > 15 && Math.abs(sw) > 2) { n++; if (Math.sign(d) === Math.sign(sw)) same++; }
    }
    expect(n).toBeGreaterThan(10);
    expect(same / n).toBeGreaterThan(0.6);
  });
  it('曲がりの形: 両端は軸の上・中ほどより手前で横へ振れる量に届く', () => {
    const n = 15, len = 300;
    const ang = lakeFishRodAngles(new Array(n).fill(0), 20, len);
    let y = 0, peak = 0, peakAt = 0;
    ang.forEach((a, i) => { y += Math.sin(a) * len / n; if (y > peak) { peak = y; peakAt = (i + 1) / n; } });
    expect(Math.abs(y)).toBeLessThan(1.5);
    expect(peak).toBeGreaterThan(17); expect(peak).toBeLessThan(23);
    expect(peakAt).toBeLessThan(0.5);
    expect(lakeFishRodAngles([0.1, 0.2], 0, 100)).toEqual([0.1, 0.2]);
  });
});

describe('ハリケーンの引き出し(§9-2)', () => {
  const h = { rootX: 0, rootY: 0, radius: 100, endsAt: 5000 };
  it('潜っている本体が範囲に入ったら引き出す', () => {
    expect(lakeHurricaneCatches(true, { x: 60, y: 60 }, h, 1000)).toBe(true);
    expect(lakeHurricaneCatches(true, { x: 90, y: 90 }, h, 1000)).toBe(false);
    expect(lakeHurricaneCatches(false, { x: 0, y: 0 }, h, 1000)).toBe(false);
    expect(lakeHurricaneCatches(true, { x: 0, y: 0 }, h, 5000)).toBe(false);
    expect(lakeHurricaneCatches(true, { x: 0, y: 0 }, null, 0)).toBe(false);
  });
});

// 社長支給「水面に浮かび上がる」を編集で使い分け(2026-12-06): 突き上げ=upper / 浮上・強制浮上=surface / 一本釣りの叩きつけ(fish→stun)は鳴らさない(吊り上げは振り上げの段で別に鳴らす)。
import { lakeLordRiseSfxOnPhase } from './lakeLordScript';
describe('浮上の音の使い分け', () => {
  it('突き上げ・浮上・強制浮上・一本釣りの叩きつけ', () => {
    expect(lakeLordRiseSfxOnPhase('upper', 'uprise')).toBe('upper');
    expect(lakeLordRiseSfxOnPhase('sub', 'rise')).toBe('surface');
    expect(lakeLordRiseSfxOnPhase('sub', 'stun')).toBe('surface');
    expect(lakeLordRiseSfxOnPhase('fish', 'stun')).toBeNull();
    expect(lakeLordRiseSfxOnPhase('stand', 'stun')).toBeNull(); // 水上で崩れた=浮上しない
    expect(lakeLordRiseSfxOnPhase('rise', 'rise')).toBeNull();
    expect(lakeLordRiseSfxOnPhase('stand', 'sink')).toBe('dive'); // 潜る
    expect(lakeLordRiseSfxOnPhase('stun', 'fish')).toBe('dive'); // 一本釣りで引き込まれる
  });
});
