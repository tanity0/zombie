// 湖の主(research/LAKE_LORD.md)の値と純関数。赤い予告の掟(出る=溜め開始/消え切る=当たる・多段は段ごと)を時刻で固定する。
import { describe, it, expect } from 'vitest';
import {
  lakeLordStandFrame, lakeLordStandDurations, lakeLordUpriseTilt, lakeLordFrame, lakeLordLook, lakeLordPickTentacle, lakeLordEngaged, lakeLordBodyExposed, lakeLordHidden,
  pickLakeLordSubSkill, pickLakeLordSurfaceSkill, lakeLordDashEnd, lakeLordDashPos, lakeLordDashRunMs, lakeLordVolleyTimes,
  lakeLordShotDirs, stepLakeLordRing, lakeLaunchHeightPx, lakeLordZoomTarget, lakeLordDamageMult, setLakeLordTentacleHitId,
  createLakeLordFields, lakeTween, stepMover, lakeLordSwimLook, lakeLordTentOut, lakeLordTentLook, LAKE_LORD_TENT_FRAMES,
  LAKE_LORD_MAEL_WINDUP_MS, LAKE_LORD_WALK_REF_PX_S, LAKE_LORD_SHOT_VOLLEYS, LAKE_LORD_SHOT_WINDUP_MS, LAKE_LORD_SHOT_PELLETS,
  LAKE_LORD_UPPER_FOLLOW_MS, LAKE_LORD_UPPER_LOCK_MS, LAKE_LAUNCH_MS, LAKE_LAUNCH_PEAK_PX, LAKE_LORD_ENGAGE_MARGIN_PX,
  LAKE_LORD_TENTACLE_SWITCH_PX, LAKE_LORD_TENTACLES, LAKE_LORD_DASH_INSET, LAKE_LORD_FRAMES, LAKE_LORD_SINK_PX,
  LAKE_LORD_SURFACE_GAP_MS, LAKE_LORD_SUB_GAP_MS, LAKE_LORD_AFTER_SKILL_STAND_MS, LAKE_LORD_UPPER_STAND_MS, LAKE_LORD_MAEL_CD_MS,
  LAKE_LORD_SURFACE_AFTER_SUB_MS, lakeLordNextSurfaceAt,
  lakeLordCameraSubject, lakeLordCameraFrame, lakeLordWideZoom, LAKE_LORD_SWIM_FRAME_W, LAKE_LORD_SWIM_FRAME_H, LAKE_LORD_SWIM_PX,
  LAKE_LORD_STAND_ART_W, LAKE_LORD_STAND_ART_H, lakeLordStandAlpha, lakeLordTentAlpha, lakeLordTentWanted, lakeMaelFxLevel, lakeMaelFxFade, lakeMaelQuakePx, LAKE_MAEL_FX_OUT_MS, LAKE_LORD_MAEL_ACTIVE_MS,
  type LakeLordFields,
  lakeLordSurfaceSpot, lakeLordSurfaceSide, LAKE_LORD_SURFACE_DIST_PX, LAKE_LORD_SURFACE_SIDE_MAX_PX,
  LAKE_LORD_HIT_W, LAKE_LORD_HIT_H, LAKE_LORD_TENT_HIT_W, LAKE_LORD_TENT_HIT_H,
} from './lakeLordScript';
import { spawnEnemyAt, usesRawHitBand, enemyRangeRect, isHiddenBossClass, isHiddenBoss } from './enemyUtils';
import { enemyContactBox } from './collisionUtils';
import { enemyHitStrip, BOSS_SPRITE_FIT } from '../pixi/renderSpec';
import { LAKE_RADIUS_X } from './lakeRare';
import { lakeContains, lakeEllipseK, LAKE_AREA_ASPECT } from '../world/lakeArea';
import { PLAYER_BASE_SPEED } from '../store/gameStore';

const LAKE = { cx: 0, cy: 0, r: LAKE_RADIUS_X };
const seq = (vals: number[]) => { let i = 0; return () => vals[i++ % vals.length]; };
const base = (p: Partial<LakeLordFields>): LakeLordFields => ({ ...createLakeLordFields(LAKE, 0, seq([0.3, 0.6])), ...p });

describe('メイルシュトローム(§8-14)', () => {
  it('歩く速さの写しは store と同じ', () => {
    expect(LAKE_LORD_WALK_REF_PX_S).toBe(PLAYER_BASE_SPEED);
  });
  it('溜めは6秒の固定値(社長「メイルシュトロームは6秒に」・湖の大きさから式で延ばさない)', () => {
    expect(LAKE_LORD_MAEL_WINDUP_MS).toBe(6000);
  });
  it('受け入れ条件(社長裁定2026-12-01で6秒を優先): 中心から一番近い縁(縦の半径)÷ 実際の歩き(基礎×ゲーム速度1.2)≤ 溜め(反応時間の余白は無い=湖の中心に居る時はほぼ逃げ切れない、を受け入れた)', () => {
    expect((LAKE_RADIUS_X * LAKE_AREA_ASPECT / (PLAYER_BASE_SPEED * 1.2)) * 1000).toBeLessThanOrEqual(LAKE_LORD_MAEL_WINDUP_MS);
  });
});

describe('赤い予告の時刻', () => {
  it('散弾: 5回それぞれが自分の溜め(出る)と発射(消え切る)を持つ・1回目は技の始まりに出る', () => {
    const t = lakeLordVolleyTimes(1000);
    expect(t.length).toBe(LAKE_LORD_SHOT_VOLLEYS);
    expect(t[0].windupAt).toBe(1000);
    for (let i = 0; i < t.length; i++) {
      expect(t[i].fireAt - t[i].windupAt).toBe(LAKE_LORD_SHOT_WINDUP_MS);
      if (i > 0) expect(t[i].windupAt).toBe(t[i - 1].fireAt);
    }
    expect(new Set(t.map(v => v.fireAt)).size).toBe(t.length);
  });
  it('突き上げ: 追う+止まる=3秒', () => {
    expect(LAKE_LORD_UPPER_FOLLOW_MS + LAKE_LORD_UPPER_LOCK_MS).toBe(3000);
  });
  it('散弾の向き: 狙いの向きを中心に左右対称', () => {
    const d = lakeLordShotDirs({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(d.length).toBe(LAKE_LORD_SHOT_PELLETS);
    expect(d[Math.floor(d.length / 2)].x).toBeCloseTo(1, 9);
    expect(d[0].y).toBeCloseTo(-d[d.length - 1].y, 9);
  });
});

describe('突き上げの赤い円', () => {
  it('追う間は慣性つきで寄る(1フレームで飛び移らない)・止まった後は動かない', () => {
    const r0 = { x: 0, y: 0, vx: 0, vy: 0 };
    const r1 = stepLakeLordRing(r0, 300, 0, 1 / 60, false);
    expect(r1.x).toBeGreaterThan(0);
    expect(r1.x).toBeLessThan(300);
    const r2 = stepLakeLordRing(r1, 300, 0, 1 / 60, true);
    expect(r2.x).toBe(r1.x);
  });
});

describe('打ち上げ(§8-12)', () => {
  it('上がって減速→落ちて加速・端は0・頂点は上りの終わり(上りが速く滞空が短い・社長「突き上げもっと勢いよく」)', () => {
    expect(lakeLaunchHeightPx(0)).toBe(0);
    expect(lakeLaunchHeightPx(LAKE_LAUNCH_MS)).toBe(0);
    expect(LAKE_LAUNCH_PEAK_PX).toBe(260);
    expect(LAKE_LAUNCH_MS).toBe(900);
    expect(lakeLaunchHeightPx(LAKE_LAUNCH_MS * 0.27)).toBeCloseTo(LAKE_LAUNCH_PEAK_PX, 6);
    expect(lakeLaunchHeightPx(LAKE_LAUNCH_MS * 0.2)).toBeGreaterThan(LAKE_LAUNCH_PEAK_PX * 0.95); // 上りは速い
    const step = LAKE_LAUNCH_MS / 10;
    const up1 = lakeLaunchHeightPx(step) - lakeLaunchHeightPx(0);
    const up2 = lakeLaunchHeightPx(3 * step) - lakeLaunchHeightPx(2 * step);
    expect(up2).toBeLessThan(up1);
  });
});

describe('コマ', () => {
  it('立ち絵はコマ1〜6のピンポン・端のコマ(1と6)は長く溜める・個体ごとに固定のばらつき(±20ms)', () => {
    const ds = lakeLordStandDurations(0.3);
    let t = 1;
    const fs: number[] = [];
    for (let i = 0; i < 10; i++) { fs.push(lakeLordStandFrame(t, 0.3)); t += ds[i]; }
    expect(fs).toEqual([0, 1, 2, 3, 4, 5, 4, 3, 2, 1]);
    expect(ds[0]).toBeGreaterThan(ds[1] + 100);
    expect(ds[5]).toBeGreaterThan(ds[4] + 100);
    for (const d of ds) expect(Math.abs(d - (d > 255 ? 340 : 170))).toBeLessThanOrEqual(20);
    expect(lakeLordStandDurations(0.3)).toEqual(ds);
    expect(lakeLordStandDurations(0.7)).not.toEqual(ds);
  });
  it('どの段でもシートの中のコマ', () => {
    for (const phase of ['sub', 'rise', 'stand', 'sink', 'stun', 'dash', 'jet', 'mael', 'shot', 'upper', 'uprise'] as const) {
      for (const t of [0, 100, 500, 2000, 5000]) {
        const f = lakeLordFrame(base({ phase, at: 0, segAt: 0, segRunAt: 300, fireAt: 1000, poseOutAt: phase === 'stand' ? 0 : undefined }), t);
        expect(f).toBeGreaterThanOrEqual(0);
        expect(f).toBeLessThan(LAKE_LORD_FRAMES);
      }
    }
  });
  it('潜り切ったら濃さ0(影・映り込みも消える)・水面で泳ぐ絵と入れ替わる・出切ったら沈み込み0', () => {
    expect(lakeLordLook(base({ surf: lakeTween(0, 0, 0, 0) }), 10).alpha).toBe(0);
    expect(lakeLordLook(base({ surf: lakeTween(0.06, 0.06, 0, 0) }), 10).alpha).toBe(0); // 泳ぐ絵のまま
    expect(lakeLordLook(base({ surf: lakeTween(0.3, 0.3, 0, 0) }), 10).alpha).toBe(1); // 立ち絵に入れ替わった
  });
  it('水の下の姿: 潜っている間は薄く(0.4)・浮上の予兆と突き上げの前は0.7へ・浮上の量で立ち絵と入れ替わる・潜った後は0.7→0.4', () => {
    const sub = base({ phase: 'sub', at: 0, surf: lakeTween(0, 0, 0, 0) });
    expect(lakeLordSwimLook(sub, 10).alpha).toBeCloseTo(0.4, 6);
    expect(lakeLordSwimLook({ ...sub, swimDarkAt: 0 }, 800).alpha).toBeCloseTo(0.7, 6);
    expect(lakeLordSwimLook({ ...sub, swimDarkAt: 0 }, 200).alpha).toBeLessThan(0.55);
    expect(lakeLordSwimLook(base({ phase: 'rise', surf: lakeTween(0.3, 0.3, 0, 0) }), 10).alpha).toBe(0);
    expect(lakeLordSwimLook(base({ phase: 'rise', surf: lakeTween(0.05, 0.05, 0, 0) }), 10).alpha).toBeCloseTo(0.7, 6);
    expect(lakeLordSwimLook(base({ phase: 'upper', at: 0, hitAt: 3000, surf: lakeTween(0, 0, 0, 0) }), 1000).alpha).toBeCloseTo(0.5, 6);
    expect(lakeLordSwimLook(base({ phase: 'upper', at: 0, hitAt: 3000, surf: lakeTween(0, 0, 0, 0) }), 3000).alpha).toBeCloseTo(0.7, 6);
    expect(lakeLordSwimLook({ ...sub, swimFadeFrom: 0.7 }, 10).alpha).toBeGreaterThan(0.65);
    expect(lakeLordSwimLook({ ...sub, swimFadeFrom: 0.7 }, 800).alpha).toBeCloseTo(0.4, 6);
    const up = lakeLordLook(base({ surf: lakeTween(0, 1, 0, 600) }), 600);
    expect(up.alpha).toBe(1);
    expect(up.sinkPx).toBe(0);
    expect(lakeLordLook(base({ surf: lakeTween(0, 1, 0, 600) }), 300).sinkPx).toBeLessThan(LAKE_LORD_SINK_PX);
  });
  it('浮上は ease-out-cubic・潜行は ease-in-quad・突き上げの浮上は行き過ぎて戻る', () => {
    const r = lakeTween(0, 1, 0, 700, 'outCubic');
    expect(lakeLordLook(base({ surf: r }), 70).surf).toBeGreaterThan(0.2); // 出だしが速い
    const k = lakeTween(1, 0, 0, 600, 'inQuad');
    expect(lakeLordLook(base({ surf: k }), 60).surf).toBeGreaterThan(0.98); // 沈み始めはゆっくり
    const ob = lakeTween(0, 1, 0, 140, 'outBack');
    expect(lakeLordLook(base({ surf: ob }), 100).sinkPx).toBeLessThan(0); // 水面より少し上へ跳ねる
  });
  it('突き上げの傾き: 90msで一気に0.75まで振り、240msで0.5へ戻って保つ', () => {
    expect(lakeLordUpriseTilt(0)).toBe(0);
    expect(lakeLordUpriseTilt(90)).toBeCloseTo(0.75, 6);
    expect(lakeLordUpriseTilt(330)).toBeCloseTo(0.5, 6);
    expect(lakeLordUpriseTilt(600)).toBeCloseTo(0.5, 6);
  });
  it('立っている間だけ浮き沈み(±8px・本体2倍)', () => {
    for (const t of [0, 400, 900, 1700]) expect(Math.abs(lakeLordLook(base({ phase: 'stand' }), t).bobPx)).toBeLessThanOrEqual(8);
    expect(lakeLordLook(base({ phase: 'dash' }), 400).bobPx).toBe(0);
  });
});

describe('触手(§8-1)', () => {
  it('本数は1本(社長「これ一体だけ」)・湖の中', () => {
    const f = createLakeLordFields(LAKE, 0, seq([0.1, 0.9, 0.5, 0.2, 0.7, 0.4]));
    expect(f.tentacles.length).toBe(LAKE_LORD_TENTACLES);
    for (const t of f.tentacles) expect(lakeContains(LAKE, t.x, t.y)).toBe(true);
  });
  it('当たりは一番近い触手へ・行き来しないよう余裕を持って移す', () => {
    const ts = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    expect(lakeLordPickTentacle(ts, 0, 60, 0)).toBe(0);
    expect(lakeLordPickTentacle(ts, 0, 100 + LAKE_LORD_TENTACLE_SWITCH_PX, 0)).toBe(1);
  });
  it('触手(潜行中の当たり)は0.5倍・それ以外は等倍', () => {
    setLakeLordTentacleHitId('a');
    expect(lakeLordDamageMult('a')).toBe(0.5);
    expect(lakeLordDamageMult('b')).toBe(1);
    setLakeLordTentacleHitId(null);
    expect(lakeLordDamageMult('a')).toBe(1);
  });
  it('慣性つきで泳ぐ(動き出しは遅い)', () => {
    const m = stepMover({ x: 0, y: 0, vx: 0, vy: 0 }, 200, 0, 1 / 60, 70, 120);
    expect(m.vx).toBeGreaterThan(0);
    expect(m.vx).toBeLessThan(70);
  });
  it('水上の段だけ本体に当たる・突き上げで潜っている間は何も当たらない', () => {
    expect(lakeLordBodyExposed('stand')).toBe(true);
    expect(lakeLordBodyExposed('stun')).toBe(true);
    expect(lakeLordBodyExposed('sub')).toBe(false);
    expect(lakeLordBodyExposed('shot')).toBe(false);
    expect(lakeLordHidden('upper')).toBe(true);
    expect(lakeLordHidden('sub')).toBe(false);
  });
});

describe('触手の出入り', () => {
  it('潜行・メイルシュトローム・散弾の間だけ出す(本体が浮上している間・突き上げの間は引っ込める)', () => {
    for (const ph of ['sub', 'mael', 'shot'] as const) expect(lakeLordTentOut(ph)).toBe(true);
    for (const ph of ['rise', 'stand', 'sink', 'stun', 'dash', 'jet', 'upper', 'uprise'] as const) expect(lakeLordTentOut(ph)).toBe(false);
  });
  it('引っ込み切ったら濃さ0・出ている間はシートの中のコマ', () => {
    expect(lakeLordTentLook(base({ tent: lakeTween(0, 0, 0, 0) }), 10).alpha).toBe(0);
    const lk = lakeLordTentLook(base({ tent: lakeTween(1, 1, 0, 0) }), 500);
    expect(lk.alpha).toBe(1);
    expect(lk.frame).toBeGreaterThanOrEqual(0);
    expect(lk.frame).toBeLessThan(LAKE_LORD_TENT_FRAMES);
  });
});

describe('交戦の範囲(§8-7)', () => {
  it('湖の中か縁から200px以内', () => {
    expect(lakeLordEngaged(LAKE, 0, 0)).toBe(true);
    expect(lakeLordEngaged(LAKE, LAKE_RADIUS_X + LAKE_LORD_ENGAGE_MARGIN_PX - 1, 0)).toBe(true);
    expect(lakeLordEngaged(LAKE, LAKE_RADIUS_X + LAKE_LORD_ENGAGE_MARGIN_PX + 1, 0)).toBe(false);
  });
});

describe('台本', () => {
  it('潜行の技: 同じ技を続けない・メイルシュトロームは待ちが明けた時だけ・湖の外なら散弾だけ', () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      expect(pickLakeLordSubSkill(() => r, { last: 'shot', maelReady: true, playerInLake: true })).not.toBe('shot');
      expect(pickLakeLordSubSkill(() => r, { last: null, maelReady: false, playerInLake: true })).not.toBe('mael');
      expect(pickLakeLordSubSkill(() => r, { last: 'shot', maelReady: true, playerInLake: false })).toBe('shot');
    }
  });
  it('浮上の技: 突進と水鉄砲の2つだけ(立ち尽くしは選ばない)・同じ技を続けない=交互', () => {
    for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
      expect(['dash', 'jet']).toContain(pickLakeLordSurfaceSkill(() => r, null));
      expect(pickLakeLordSurfaceSkill(() => r, 'dash')).toBe('jet');
      expect(pickLakeLordSurfaceSkill(() => r, 'jet')).toBe('dash');
    }
    expect(new Set([0, 0.99].map(r => pickLakeLordSurfaceSkill(() => r, null)))).toEqual(new Set(['dash', 'jet']));
  });
  it('浮上の時計: 浮上の後だけ間を取り直す・潜行の技の途中で時刻が来ていたら戻ってすぐ浮上する(先送りしない)', () => {
    // 浮上の後(rearm)=新しい間。
    expect(lakeLordNextSurfaceAt(1000, 20000, true, 8000)).toBe(28000);
    // 潜行の技の最中に時刻(15000)が過ぎていた=戻ってから LAKE_LORD_SURFACE_AFTER_SUB_MS 後(新しい間を取り直さない)。
    expect(lakeLordNextSurfaceAt(15000, 20000, false, 8000)).toBe(20000 + LAKE_LORD_SURFACE_AFTER_SUB_MS);
    // まだ先なら時計はそのまま。
    expect(lakeLordNextSurfaceAt(30000, 20000, false, 8000)).toBe(30000);
    // 戻ってからの浮上は次の潜行の技より先(浮上の予兆 0.8 秒も入る)。
    expect(LAKE_LORD_SURFACE_AFTER_SUB_MS).toBeLessThan(LAKE_LORD_SUB_GAP_MS[0]);
    expect(LAKE_LORD_SURFACE_AFTER_SUB_MS).toBeGreaterThan(800);
  });
  it('台本の間(叩き台・社長「突き上げとメイルシュトロームと散弾が多い」): 浮上 7〜10秒・潜行の技の間 6〜9秒・浮上の技の後の立ち尽くし2秒・メイルシュトロームの待ち30秒', () => {
    expect(LAKE_LORD_SURFACE_GAP_MS).toEqual([7000, 10000]);
    expect(LAKE_LORD_SUB_GAP_MS).toEqual([6000, 9000]);
    expect(LAKE_LORD_AFTER_SKILL_STAND_MS).toBe(2000);
    expect(LAKE_LORD_UPPER_STAND_MS).toBe(2000);
    expect(LAKE_LORD_MAEL_CD_MS).toBe(30000);
  });
  it('突進: 終点は湖の中(縁から内側)・プレイヤーの方へ・走りは両端で止まる', () => {
    const to = lakeLordDashEnd(LAKE, { x: -200, y: 0 }, { x: 0, y: 0 });
    expect(to.x).toBeGreaterThan(0);
    expect(lakeEllipseK(LAKE, to.x, to.y, -LAKE_LORD_DASH_INSET)).toBeCloseTo(1, 6);
    const from = { x: -200, y: 0 };
    expect(lakeLordDashPos(from, to, 0)).toEqual(from);
    expect(lakeLordDashPos(from, to, 1).x).toBeCloseTo(to.x, 9);
    const v0 = lakeLordDashPos(from, to, 0.02).x - from.x;
    const vm = lakeLordDashPos(from, to, 0.51).x - lakeLordDashPos(from, to, 0.49).x;
    expect(v0).toBeLessThan(vm);
    expect(lakeLordDashRunMs(from, to)).toBeGreaterThan(0);
  });
});

describe('ズーム(§8-16)', () => {
  it('交戦中は湖の横幅が画面の幅に入る引き・最大引きより引かない(今の湖は 0.40 でも横に入らない=0.40 で止まる)', () => {
    const z = lakeLordZoomTarget(true, 430, LAKE_RADIUS_X, 0.4)!;
    expect(z).toBe(0.4);
    expect(430 / z).toBeLessThan(LAKE_RADIUS_X * 2); // 入らないことを固定(ZOOM_MIN_ABS は変えない)
    const zs = lakeLordZoomTarget(true, 430, 376, 0.4)!; // 前の大きさなら入る
    expect(430 / zs).toBeGreaterThanOrEqual(376 * 2);
    expect(lakeLordZoomTarget(false, 430, LAKE_RADIUS_X, 0.4)).toBeNull();
  });
});

describe('泳ぐ姿の濃さ: 予兆を解いた後(品質監査 C-2)', () => {
  it('swimFadeAt から 0.8 秒で 0.4 へ戻る(段の始まりではなく解いた時刻から)', async () => {
    const m = await import('./lakeLordScript');
    const base = m.createLakeLordFields({ cx: 0, cy: 0, r: 376 }, 0, () => 0.5);
    const ll = { ...base, phase: 'sub' as const, at: 0, swimFadeFrom: 0.6, swimFadeAt: 5000 };
    expect(m.lakeLordSwimLook(ll, 5000).alpha).toBeCloseTo(0.6, 6);
    expect(m.lakeLordSwimLook(ll, 5000 + m.LAKE_LORD_SWIM_OMEN_MS).alpha).toBeCloseTo(m.LAKE_LORD_SWIM_ALPHA, 6);
  });
});

describe('死体が沈み切るまで(湖の干上がりの起点)', () => {
  it('浮上(または死亡の見せ場の長い方)+沈む長さ', async () => {
    const m = await import('./lakeLordScript');
    expect(m.lakeLordCorpseSunkMs()).toBe(m.LAKE_LORD_CORPSE_RISE_MS + m.LAKE_LORD_CORPSE_SINK_MS);
    expect(m.lakeLordCorpseSunkMs(2510)).toBe(2510 + m.LAKE_LORD_CORPSE_SINK_MS);
  });
});

describe('泳ぐ姿が主・触手は頭の上(社長指示2026-12-01「シルエットに触手がくっついてるイメージ」)', () => {
  it('頭の上は泳ぐ向きの前寄り・左右を返すと付ける位置も返る', async () => {
    const m = await import('./lakeLordScript');
    const b = { x: 1000, y: 500 };
    const r = m.lakeLordSwimHead(b, 1), l = m.lakeLordSwimHead(b, -1);
    expect(r.x).toBeGreaterThan(b.x);
    expect(l.x).toBeLessThan(b.x);
    expect(r.x - b.x).toBeCloseTo(b.x - l.x, 9);
    expect(r.y).toBeLessThan(b.y + m.LAKE_LORD_HIT_H / 2); // 絵の底より上
  });
  it('当たりの箱(疑似餌)は根元から触手の向きへ・立ち上げで触手の根元は泳ぐ姿の頭の上', async () => {
    const m = await import('./lakeLordScript');
    const root = { x: 0, y: 0 };
    expect(m.lakeLordTentHitFromRoot(root, 1).x).toBeCloseTo(m.LAKE_LORD_TENT_LURE_DX, 9);
    expect(m.lakeLordTentHitFromRoot(root, -1).x).toBeCloseTo(-m.LAKE_LORD_TENT_LURE_DX, 9);
    const f = m.createLakeLordFields(LAKE, 0, seq([0.1, 0.9, 0.5]));
    const head = m.lakeLordSwimHead(f.body!, f.swimFace ?? 1);
    expect(f.tentRoot).toEqual(head);
    expect(f.tentacles[0].x).toBeCloseTo(m.lakeLordTentHitFromRoot(head, f.tentFace ?? 1).x, 9);
  });
  it('コマ送りは泳ぐ速さに合わせる(止まりかけは遅く・速いと速く)', async () => {
    const m = await import('./lakeLordScript');
    expect(m.lakeLordSwimFrameRate(0)).toBe(m.LAKE_LORD_SWIM_FRAME_RATE_MIN);
    expect(m.lakeLordSwimFrameRate(50)).toBeLessThan(m.lakeLordSwimFrameRate(120));
    expect(m.lakeLordSwimFrameRate(10000)).toBe(m.LAKE_LORD_SWIM_FRAME_RATE_MAX);
    const base = m.createLakeLordFields(LAKE, 0, () => 0.5);
    expect(m.lakeLordSwimLook({ ...base, swimFrame: 3.7 }, 0).frame).toBe(3);
    expect(m.lakeLordSwimLook({ ...base, swimFrame: 12.2 }, 0).frame).toBe(2);
  });
  it('本体の大きさに合わせた値(2倍の後に8割=社長指示2026-12-01「浮上した本体 8割くらいに」): 口の位置・沈む深さ・体当たりの幅・浮き沈み', async () => {
    const m = await import('./lakeLordScript');
    expect(m.LAKE_LORD_VISUAL_SCALE).toBeCloseTo(6.0 * 0.8, 6);
    expect(m.LAKE_LORD_SINK_PX).toBeCloseTo(520 * 0.8, 6);
    expect(m.LAKE_LORD_BOB_PX).toBeCloseTo(8 * 0.8, 6);
    expect(m.LAKE_LORD_HIT_W).toBeCloseTo(200 * 0.8, 6);
    expect(m.LAKE_LORD_DASH_HALF_W).toBe(m.LAKE_LORD_HIT_W / 2 - 8);
    expect(m.LAKE_LORD_MOUTH_DX).toBe(95);
    expect(m.LAKE_LORD_MOUTH_DY).toBe(-190);
    // カメラの被写体の立ち絵の寸法は表示の倍率から出す(固定値を持たない)。
    expect(m.LAKE_LORD_STAND_ART_H).toBeCloseTo(m.LAKE_LORD_HIT_H * m.LAKE_LORD_VISUAL_SCALE * 1.5, 6);
    // 触手は8割(1.15 → 0.92)・当たりの箱も8割(64×36 → 51×29)。泳ぐ姿は変えない(3.0)。
    expect(m.LAKE_LORD_TENT_PX).toBeCloseTo(1.15 * 0.8, 6);
    expect(m.LAKE_LORD_TENT_HIT_W).toBe(Math.round(64 * 0.8));
    expect(m.LAKE_LORD_TENT_HIT_H).toBe(Math.round(36 * 0.8));
    expect(m.LAKE_LORD_SWIM_PX).toBe(3.0);
  });
  it('突き上げの跳ね: 出だしは速く・頂点の後は戻る・端は0', async () => {
    const m = await import('./lakeLordScript');
    expect(m.lakeLordUpriseJumpPx(0)).toBe(0);
    expect(m.lakeLordUpriseJumpPx(m.LAKE_LORD_UPPER_JUMP_MS)).toBe(0);
    expect(m.lakeLordUpriseJumpPx(m.LAKE_LORD_UPPER_JUMP_MS * 0.35)).toBeCloseTo(m.LAKE_LORD_UPPER_JUMP_PX, 6);
    expect(m.lakeLordUpriseJumpPx(m.LAKE_LORD_UPPER_JUMP_MS * 0.1)).toBeGreaterThan(m.LAKE_LORD_UPPER_JUMP_PX * 0.5);
  });
});

// 2026-12-01(社長指示「見切れるか見切れないかくらい寄って」「それ主が下にいるからでしょ」): 湖の主もボス戦のカメラで写す。
describe('★湖の主のカメラ(ほかのボスと同じ寄せ・2026-12-01)', () => {
  const mk = (ll: LakeLordFields, extra: Partial<{ libAlerted: boolean; health: number; corpseUntil: number }> = {}) => ({
    type: 'lake-lord', x: 0, y: 0, width: 64, height: 36, health: 100, libAlerted: true, lakeLord: ll, ...extra,
  });
  it('気づいている・生きている・死体でない時だけ被写体', () => {
    const ll = base({ phase: 'sub' });
    expect(lakeLordCameraSubject(mk(ll))).toBe(true);
    expect(lakeLordCameraSubject(mk(ll, { libAlerted: false }))).toBe(false);
    expect(lakeLordCameraSubject(mk(ll, { health: 0 }))).toBe(false);
    expect(lakeLordCameraSubject(mk(ll, { corpseUntil: 5 }))).toBe(false);
    expect(lakeLordCameraSubject({ ...mk(ll), type: 'thor' })).toBe(false);
  });
  it('潜っている間は泳ぐ姿(本体の位置=絵の底の真ん中)を写す=当たり(触手)の位置ではない', () => {
    const ll = base({ phase: 'sub', body: { x: 300, y: 200 } });
    const f = lakeLordCameraFrame({ ...mk(ll), x: -500, y: -500 }); // 触手(当たり)は遠くに居る
    expect(f.box.x + f.box.width / 2).toBe(300);
    expect(f.box.y + f.box.height).toBe(200);                       // 箱の底=絵の底
    expect(f.artHalfW).toBeCloseTo(LAKE_LORD_SWIM_FRAME_W * LAKE_LORD_SWIM_PX / 2, 9);
    expect(f.box.y + f.box.height / 2 - f.artTopUp).toBeCloseTo(200 - LAKE_LORD_SWIM_FRAME_H * LAKE_LORD_SWIM_PX, 9); // 絵の上端
  });
  it('水上は本体の箱(本体の位置が箱の中心)・絵は立ち絵の寸法', () => {
    const ll = base({ phase: 'stand', body: { x: 300, y: 200 } });
    const f = lakeLordCameraFrame(mk(ll));
    expect(f.box.x + f.box.width / 2).toBe(300);
    expect(f.box.y + f.box.height / 2).toBe(200);
    expect(f.artHalfW).toBeCloseTo(LAKE_LORD_STAND_ART_W / 2, 9);
    expect(f.artTopUp).toBeCloseTo(LAKE_LORD_STAND_ART_H - f.box.height / 2, 9);
  });
  it('湖全体へ引くのはメイルシュトロームの間だけ(値は湖の横幅を入れる式)', () => {
    expect(lakeLordWideZoom('mael', 430, LAKE_RADIUS_X, 0.4)).toBe(lakeLordZoomTarget(true, 430, LAKE_RADIUS_X, 0.4));
    for (const ph of ['sub', 'rise', 'stand', 'sink', 'stun', 'dash', 'jet', 'shot', 'upper', 'uprise'] as const) {
      expect(lakeLordWideZoom(ph, 430, LAKE_RADIUS_X, 0.4)).toBeNull();
    }
    expect(lakeLordWideZoom(undefined, 430, LAKE_RADIUS_X, 0.4)).toBeNull();
  });
});

// 社長報告2026-12-01(v0.25.6028・iPhone)「ボスが2体になっちゃった。おそらく触手と分離してる」:
// 立ち絵(浮上の姿)と触手(潜行の姿)は同じ1体の別の姿。どの段・どの浮上の量・どの触手の出方でも、2つが同時に見える瞬間は無い。
describe('立ち絵と触手を同時に出さない', () => {
  const PHASES: LakeLordFields['phase'][] = ['sub', 'rise', 'stand', 'sink', 'stun', 'dash', 'jet', 'mael', 'shot', 'upper', 'uprise'];
  const SURF = [0, 0.05, 0.12, 0.13, 0.2, 0.26, 0.5, 1];
  const TENT = [0, 0.04, 0.05, 0.5, 1];
  it('全ての段×浮上の量×触手の出方で、立ち絵の濃さ>0 と 触手の濃さ>0 が同時に成り立たない', () => {
    for (const phase of PHASES) for (const sv of SURF) for (const tv of TENT) {
      const ll = base({ phase, at: 0, surf: lakeTween(sv, sv, 0, 0), tent: lakeTween(tv, tv, 0, 0) });
      for (const gt of [0, 500, 3000]) {
        const st = lakeLordStandAlpha(ll, gt), te = lakeLordTentAlpha(ll, gt);
        expect(st > 0 && te > 0, `${phase} surf=${sv} tent=${tv} gt=${gt}`).toBe(false);
      }
    }
  });
  it('潜行の技(メイルシュトローム・散弾・突き上げの追い)と潜行の間は、浮上の量が残っていても立ち絵は出ない', () => {
    for (const phase of ['sub', 'mael', 'shot', 'upper'] as const) {
      const ll = base({ phase, at: 0, surf: lakeTween(1, 1, 0, 0) });
      expect(lakeLordStandAlpha(ll, 100)).toBe(0);
    }
  });
  it('浮上の待ち(riseAt)の間は触手を引っ込める=触手が引っ込み切ってから浮上する', () => {
    expect(lakeLordTentWanted(base({ phase: 'sub' }))).toBe(true);
    expect(lakeLordTentWanted(base({ phase: 'sub', riseAt: 1000 }))).toBe(false);
    expect(lakeLordTentWanted(base({ phase: 'mael' }))).toBe(true);
    expect(lakeLordTentWanted(base({ phase: 'rise' }))).toBe(false);
  });
  it('水上の段で立ち絵が出切っていれば立ち絵だけ(触手は0)', () => {
    const ll = base({ phase: 'stand', at: 0, surf: lakeTween(1, 1, 0, 0), tent: lakeTween(1, 1, 0, 0) });
    expect(lakeLordStandAlpha(ll, 10)).toBe(1);
    expect(lakeLordTentAlpha(ll, 10)).toBe(0);
  });
});

// 社長指示2026-12-01「予備中に雨が降り出し、発動時にピーク」: メイルシュトロームの見せ方(湖の絵の振動・湖の上の雨)の強さの曲線。
describe('メイルシュトロームの見せ方の強さ', () => {
  const W = LAKE_LORD_MAEL_WINDUP_MS, A = LAKE_LORD_MAEL_ACTIVE_MS;
  it('溜めの始まりで降り出す(ぱらぱら=0より大きく小さい)', () => {
    expect(lakeMaelFxLevel(0)).toBeGreaterThan(0);
    expect(lakeMaelFxLevel(0)).toBeLessThan(0.15);
    expect(lakeMaelFxLevel(-1)).toBe(0);
  });
  it('溜めの間は強まり続け、後半ほど速く強まる', () => {
    let prev = -1;
    for (let t = 0; t < W; t += 250) { const v = lakeMaelFxLevel(t); expect(v).toBeGreaterThan(prev); prev = v; }
    const firstHalf = lakeMaelFxLevel(W / 2) - lakeMaelFxLevel(0);
    const secondHalf = lakeMaelFxLevel(W - 1) - lakeMaelFxLevel(W / 2);
    expect(secondHalf).toBeGreaterThan(firstHalf * 2);
  });
  it('発動の瞬間がピーク(1)で、渦の5秒はピークのまま・終わったら0', () => {
    expect(lakeMaelFxLevel(W - 1)).toBeCloseTo(1, 2);
    expect(lakeMaelFxLevel(W)).toBe(1);
    expect(lakeMaelFxLevel(W + A - 1)).toBe(1);
    expect(lakeMaelFxLevel(W + A)).toBe(0);
  });
  it('止む時は慣性つき(加速→減速)で0へ', () => {
    expect(lakeMaelFxFade(1, 0)).toBe(1);
    expect(lakeMaelFxFade(1, LAKE_MAEL_FX_OUT_MS)).toBe(0);
    const a = 1 - lakeMaelFxFade(1, LAKE_MAEL_FX_OUT_MS * 0.1), b = lakeMaelFxFade(1, LAKE_MAEL_FX_OUT_MS * 0.9);
    expect(a).toBeLessThan(0.05); // 動き始めはゆっくり
    expect(b).toBeLessThan(0.05); // 止まる前もゆっくり
  });
  it('湖の絵の振れは強さに比例し、ピークで叩き台の範囲(2〜4px)に収まる', () => {
    let max = 0;
    for (let t = 0; t < 1000; t += 1) max = Math.max(max, Math.abs(lakeMaelQuakePx(t, 1)));
    expect(max).toBeGreaterThanOrEqual(2);
    expect(max).toBeLessThanOrEqual(4);
    expect(Math.abs(lakeMaelQuakePx(123, 0))).toBe(0);
  });
});

// 社長指示2026-12-02「飛び出てくる時できるだけプレイヤーの裏の位置を意識してほしい(前だと常に透けちゃうので)」。
describe('浮上する所: プレイヤーの奥 → 横 → 手前の順(lakeLordSurfaceSpot)', () => {
  const ident = (p: { x: number; y: number }) => p;
  const foot = (s: { y: number }) => s.y + LAKE_LORD_HIT_H / 2;
  it('奥が空いていれば、手前に居ても奥を選ぶ(足元がプレイヤーより奥)', () => {
    const pf = { x: 1000, y: 1000 };
    const body = { x: 1000, y: 1200 }; // 手前(画面の下)を泳いでいる
    const r = lakeLordSurfaceSpot(body, pf, ident);
    expect(r.side).toBe('behind');
    expect(foot(r.spot)).toBeLessThan(pf.y);
  });
  it('奥の候補は適度な距離(近すぎ・遠すぎより、LAKE_LORD_SURFACE_DIST_PX に近い方)', () => {
    const pf = { x: 1000, y: 1000 };
    const r = lakeLordSurfaceSpot({ x: 1000, y: 900 }, pf, ident);
    const d = Math.hypot(r.spot.x - pf.x, foot(r.spot) - pf.y);
    expect(d).toBeGreaterThan(LAKE_LORD_SURFACE_DIST_PX * 0.5);
    expect(d).toBeLessThan(LAKE_LORD_SURFACE_DIST_PX * 1.5);
  });
  it('奥に場所が無い時(寄せる関数が足元をプレイヤーより奥へ置かせない)は横、手前は最後の手段', () => {
    const pf = { x: 1000, y: 1000 };
    // 足元の最小=プレイヤーの足元(地平線の薄れ・湖の奥の縁の代わり)。
    const placeSide = (p: { x: number; y: number }) => ({ x: p.x, y: Math.max(p.y, pf.y - LAKE_LORD_HIT_H / 2) });
    const r = lakeLordSurfaceSpot({ x: 1000, y: 1300 }, pf, placeSide);
    expect(r.side).toBe('side');
    expect(Math.abs(foot(r.spot) - pf.y)).toBeLessThan(LAKE_LORD_SURFACE_SIDE_MAX_PX);
    // 足元をプレイヤーより 100px 手前より奥へ置けない=手前しか無い。
    const placeFront = (p: { x: number; y: number }) => ({ x: p.x, y: Math.max(p.y, pf.y + 100 - LAKE_LORD_HIT_H / 2) });
    expect(lakeLordSurfaceSpot({ x: 1000, y: 1300 }, pf, placeFront).side).toBe('front');
  });
  it('候補は必ず寄せる関数(placeBody=湖・可視域・地平線・行ける帯)を通った後の所', () => {
    const pf = { x: 1000, y: 1000 };
    const clampBox = (p: { x: number; y: number }) => ({ x: Math.max(900, Math.min(1100, p.x)), y: Math.max(850, Math.min(1150, p.y)) });
    for (const body of [{ x: 500, y: 500 }, { x: 1500, y: 1500 }, { x: 1000, y: 1000 }]) {
      const r = lakeLordSurfaceSpot(body, pf, clampBox);
      expect(r.spot.x).toBeGreaterThanOrEqual(900); expect(r.spot.x).toBeLessThanOrEqual(1100);
      expect(r.spot.y).toBeGreaterThanOrEqual(850); expect(r.spot.y).toBeLessThanOrEqual(1150);
    }
  });
  it('前後の区分(足元どうしの差)', () => {
    const pf = { x: 0, y: 500 };
    expect(lakeLordSurfaceSide({ x: 0, y: 500 - LAKE_LORD_HIT_H / 2 - 20 }, pf)).toBe('behind');
    expect(lakeLordSurfaceSide({ x: 0, y: 500 - LAKE_LORD_HIT_H / 2 }, pf)).toBe('side');
    expect(lakeLordSurfaceSide({ x: 0, y: 500 - LAKE_LORD_HIT_H / 2 + 60 }, pf)).toBe('front');
  });
});

// 社長指示2026-12-02「当たり範囲が全体になっちゃってるので、ここは裏ボスと同じにして。扱い裏ボスでいいです」。
describe('当たりの範囲: 水上の本体は裏ボスと同じ生の帯・潜っている間の触手は今までの帯', () => {
  const mk = (phase: LakeLordFields['phase']) => ({
    ...spawnEnemyAt('lake-lord', 1000, 1000, 0), x: 920, y: 972, width: LAKE_LORD_HIT_W, height: LAKE_LORD_HIT_H,
    lakeLord: { ...createLakeLordFields({ cx: 1000, cy: 1000, r: 400 }, 0, () => 0.5), phase },
  });
  it('水上(浮上・立ち・突進・水鉄砲・気絶・潜る途中)=e の箱そのもの(絵の全体ではない)', () => {
    for (const ph of ['rise', 'stand', 'dash', 'jet', 'stun', 'sink', 'uprise'] as const) {
      const e = mk(ph);
      expect(usesRawHitBand(e)).toBe(true);
      expect(enemyRangeRect(e)).toEqual({ x: 920, y: 972, width: LAKE_LORD_HIT_W, height: LAKE_LORD_HIT_H });
      expect(enemyContactBox(e)).toEqual({ x: 920, y: 972, width: LAKE_LORD_HIT_W, height: LAKE_LORD_HIT_H });
    }
  });
  it('潜行(触手)=今までの足元の帯(enemyHitStrip)のまま', () => {
    for (const ph of ['sub', 'shot', 'mael'] as const) {
      const e = { ...mk(ph), width: LAKE_LORD_TENT_HIT_W, height: LAKE_LORD_TENT_HIT_H };
      expect(usesRawHitBand(e)).toBe(false);
      expect(enemyRangeRect(e)).toEqual(enemyHitStrip(e));
      expect(enemyContactBox(e)).toEqual(enemyHitStrip(e));
    }
  });
  it('本体の帯は裏ボスの決め方(絵に対する帯の比=BOSS_SPRITE_FIT の範囲・帯の底=絵の足元)', () => {
    const fits = Object.values(BOSS_SPRITE_FIT);
    const hMin = Math.min(...fits.map(f => f.h)), hMax = Math.max(...fits.map(f => f.h));
    const wMin = Math.min(...fits.map(f => f.w));
    const w = LAKE_LORD_HIT_W / LAKE_LORD_STAND_ART_W, h = LAKE_LORD_HIT_H / LAKE_LORD_STAND_ART_H;
    expect(h).toBeGreaterThanOrEqual(hMin); expect(h).toBeLessThanOrEqual(hMax);
    // 幅は胴(水面の所)に合わせた=裏ボスの一番細い帯(phillboss 0.25)以上・絵の全幅より十分細い。
    expect(w).toBeGreaterThanOrEqual(wMin); expect(w).toBeLessThan(0.6);
    // 今までの当たり(絵の幅×0.55・高さ×0.5)より小さい。
    expect(LAKE_LORD_HIT_W).toBeLessThan(LAKE_LORD_STAND_ART_W * 0.55);
    expect(LAKE_LORD_HIT_H).toBeLessThan(LAKE_LORD_STAND_ART_H * 0.5);
  });
  it('裏ボスの区分に入る(isHiddenBoss=描画の枝は別のまま)', () => {
    expect(isHiddenBossClass('lake-lord')).toBe(true);
    expect(isHiddenBoss('lake-lord')).toBe(false);
    expect(isHiddenBossClass('mutant-wraith')).toBe(false);
  });
});
