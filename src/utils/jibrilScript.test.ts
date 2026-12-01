import { describe, it, expect } from 'vitest';
import {
  jibrilVolleyMode, jibrilConsecrateEligible, pickJibrilMove, pickJibrilCombo,
  JIBRIL_HANDGUN_DIST, JIBRIL_CONSECRATE_RANGE, JIBRIL_LANTERN_CHANCE, JIBRIL_COMBO_CHANCE,
  trinityVertices, planTrinityTriangle, pickTrinityRotation, pickTrinityBodyIndex, trinityLanceEnd,
  planTrinityTimes, trinityFlightMs, trinityLanternPos, trinityBodyPose, trinityClonePose,
  TRINITY_SHRINK_STEPS, TRINITY_PRE_SHRINK, trinityPhasedWindow,
} from './jibrilScript';
import { ANGEL_JIBRIL_TUNING_DEFAULTS as JBD } from './angelScript';
import { NEW_MOVE_PRE_ROLL_CHANCE, NEW_MOVE_FORCE_AFTER_MS } from './newMovePreRoll';

describe('jibrilVolleyMode', () => {
  it('close within handgun distance, snipe beyond', () => {
    expect(jibrilVolleyMode(JIBRIL_HANDGUN_DIST)).toBe('close');
    expect(jibrilVolleyMode(JIBRIL_HANDGUN_DIST + 1)).toBe('snipe');
  });
});

describe('jibrilConsecrateEligible (§6.28-6 #4: Phase2限定・密着帯)', () => {
  it('requires phase 2, in-range, and off cooldown', () => {
    expect(jibrilConsecrateEligible(2, JIBRIL_CONSECRATE_RANGE, true)).toBe(true);
    expect(jibrilConsecrateEligible(1, JIBRIL_CONSECRATE_RANGE, true)).toBe(false);
    expect(jibrilConsecrateEligible(2, JIBRIL_CONSECRATE_RANGE + 1, true)).toBe(false);
    expect(jibrilConsecrateEligible(2, JIBRIL_CONSECRATE_RANGE, false)).toBe(false);
  });
});

describe('pickJibrilMove', () => {
  it('prefers consecrate whenever eligible, regardless of the roll', () => {
    expect(pickJibrilMove(2, 100, true, () => 0.99)).toBe('consecrate');
  });
  it('falls back to the lantern/lance/volley split when consecrate is not eligible', () => {
    // v0.25.3221(社長指示): lantern 0.25 / lance 0.35 / volley 0.40 の3択(旧2択テストは仕様ドリフト
    // でv0.25.3269まで赤いままだった=検収時に現仕様へ更新)。
    expect(pickJibrilMove(1, 100, true, () => 0)).toBe('lantern');
    expect(pickJibrilMove(1, 100, true, () => JIBRIL_LANTERN_CHANCE + 0.01)).toBe('lance');
    expect(pickJibrilMove(1, 100, true, () => 0.99)).toBe('volley');
  });
});

describe('pickJibrilCombo (§6.28-6 Phase2連携)', () => {
  it('only fires in phase 2', () => {
    expect(pickJibrilCombo('lantern', 1, () => 0)).toBeNull();
  });
  it('fires under the shared chance for both lantern and consecrate', () => {
    expect(pickJibrilCombo('lantern', 2, () => JIBRIL_COMBO_CHANCE - 0.01)).toBe('volley');
    expect(pickJibrilCombo('lantern', 2, () => JIBRIL_COMBO_CHANCE + 0.01)).toBeNull();
    expect(pickJibrilCombo('consecrate', 2, () => JIBRIL_COMBO_CHANCE - 0.01)).toBe('volley');
  });
  it('no followup for volley itself', () => {
    expect(pickJibrilCombo('volley', 2, () => 0)).toBeNull();
  });
});

// ---- 三位の槍(trinity・2026-11-30) ----------------------------------------------------------
describe('三位の槍: 三角形の置き方', () => {
  const C = { x: 100, y: 50 };
  it('3頂点は中心から同じ距離・互いに120°(正三角形)・重心が中心', () => {
    const v = trinityVertices(C.x, C.y, 160, 0.3);
    expect(v).toHaveLength(3);
    for (const p of v) expect(Math.hypot(p.x - C.x, p.y - C.y)).toBeCloseTo(160, 6);
    expect((v[0].x + v[1].x + v[2].x) / 3).toBeCloseTo(C.x, 6);
    expect((v[0].y + v[1].y + v[2].y) / 3).toBeCloseTo(C.y, 6);
    const side = Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y);
    expect(Math.hypot(v[1].x - v[2].x, v[1].y - v[2].y)).toBeCloseTo(side, 6);
    expect(Math.hypot(v[2].x - v[0].x, v[2].y - v[0].y)).toBeCloseTo(side, 6);
  });
  it('全部収まるなら渡した回転・大きさのまま', () => {
    const r = planTrinityTriangle(C, 160, 1.1, () => true);
    expect(r.fitted).toBe(true);
    expect(r.rotation).toBe(1.1);
    expect(r.radius).toBe(160);
  });
  it('回転を変えれば収まるなら、縮めずに回す', () => {
    const fits = (p: { x: number; y: number }) => p.y >= C.y - 100; // 中心より100px以上 上には置けない帯
    const r = planTrinityTriangle(C, 160, -Math.PI / 2, fits); // 真上に頂点=そのままでは収まらない
    expect(r.fitted).toBe(true);
    expect(r.radius).toBe(160);
    expect(r.rotation).not.toBe(-Math.PI / 2);
    expect(r.verts.every(fits)).toBe(true);
  });
  it('回すより先に、向きを変えずに少しだけ縮める段を試す(160→136)', () => {
    const fits = (p: { x: number; y: number }) => Math.hypot(p.x - C.x, p.y - C.y) <= 140;
    const r = planTrinityTriangle(C, 160, 0.4, fits);
    expect(r.fitted).toBe(true);
    expect(r.rotation).toBe(0.4); // 向きはランダムのまま
    expect(r.radius).toBeCloseTo(160 * TRINITY_PRE_SHRINK, 6);
  });
  it('回しても収まらなければ縮める', () => {
    const fits = (p: { x: number; y: number }) => Math.hypot(p.x - C.x, p.y - C.y) <= 100; // 半径100の円の中だけ
    const r = planTrinityTriangle(C, 160, 0, fits);
    expect(r.fitted).toBe(true);
    expect(r.radius).toBeCloseTo(160 * 0.6, 6); // 0.65(104)まではだめ・0.6(96)で入る=入る中で一番大きい段
  });
  it('どうしても収まらない時は一番小さい形で fitted=false(呼び手が帯へ押し込む)', () => {
    const r = planTrinityTriangle(C, 160, 0, () => false);
    expect(r.fitted).toBe(false);
    expect(r.radius).toBeCloseTo(160 * TRINITY_SHRINK_STEPS[TRINITY_SHRINK_STEPS.length - 1], 6);
  });
  it('向きは毎回ランダム(乱数がそのまま角度になる・0〜2π)', () => {
    expect(pickTrinityRotation(() => 0)).toBe(0);
    expect(pickTrinityRotation(() => 0.25)).toBeCloseTo(Math.PI / 2, 9);
    expect(pickTrinityRotation(() => 0.999)).toBeLessThan(Math.PI * 2);
    const seen = new Set<number>();
    for (let i = 0; i < 50; i++) seen.add(Math.round(pickTrinityRotation() * 100));
    expect(seen.size).toBeGreaterThan(20);
  });
  it('本体の頂点は毎回ランダム(0/1/2 がどれも出る・範囲外にならない)', () => {
    expect(pickTrinityBodyIndex(() => 0)).toBe(0);
    expect(pickTrinityBodyIndex(() => 0.34)).toBe(1);
    expect(pickTrinityBodyIndex(() => 0.67)).toBe(2);
    expect(pickTrinityBodyIndex(() => 0.9999)).toBe(2);
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(pickTrinityBodyIndex());
    expect([...seen].sort()).toEqual([0, 1, 2]);
  });
});

describe('三位の槍: 3本の向きと時刻', () => {
  const home = { x: 0, y: 0 }, R = 300;
  it('3本とも頂点から中心を通って、中心より先(縁)まで伸びる=3本が中心で交わる', () => {
    const C = { x: 40, y: -30 };
    for (const v of trinityVertices(C.x, C.y, 160, 0.7)) {
      const e = trinityLanceEnd(v, C, home, R);
      const dx = e.x - v.x, dy = e.y - v.y, L = Math.hypot(dx, dy);
      const t = ((C.x - v.x) * dx + (C.y - v.y) * dy) / (L * L);
      expect(t).toBeGreaterThan(0); expect(t).toBeLessThan(1); // 中心は線分の途中
      expect(Math.abs((C.x - v.x) * dy - (C.y - v.y) * dx) / L).toBeLessThan(1e-6); // 中心は線の上
      expect(Math.hypot(e.x - home.x, e.y - home.y)).toBeCloseTo(R, 6); // 終点はアリーナの縁
    }
  });
  it('撃つ時刻は3本で1つ=溜めの頭+消える+居ない+現れる+飛ぶ時間', () => {
    const tm = planTrinityTimes(1000, JBD.trinity, 1200);
    expect(tm.hideAt).toBe(1000 + JBD.trinity.vanishMs);
    expect(tm.appearAt).toBe(tm.hideAt + JBD.trinity.hiddenMs);
    expect(tm.shownAt).toBe(tm.appearAt + JBD.trinity.appearMs);
    expect(tm.fireAt).toBe(tm.shownAt + 1200);
  });
  it('飛ぶ時間は一番長い線をランタンの速さで飛ぶ時間(最短の溜め未満にしない)', () => {
    expect(trinityFlightMs([275, 550, 100], 275, 360)).toBeCloseTo(2000, 6);
    expect(trinityFlightMs([10, 20, 30], 275, 360)).toBe(360);
  });
  it('ランタンは現れ切るまで出ず、撃つ時刻ちょうどに終点へ着く(加速→減速)', () => {
    const v = { x: 0, y: 0 }, e = { x: 300, y: 0 };
    expect(trinityLanternPos(v, e, 1000, 3000, 999)).toBeNull();
    expect(trinityLanternPos(v, e, 1000, 3000, 1000)!.x).toBeCloseTo(0, 6);
    expect(trinityLanternPos(v, e, 1000, 3000, 3000)!.x).toBeCloseTo(300, 6);
    const at = (t: number) => trinityLanternPos(v, e, 1000, 3000, t)!.x;
    const vStart = at(1100) - at(1000), vMid = at(2100) - at(2000), vEnd = at(3000) - at(2900);
    expect(vMid).toBeGreaterThan(vStart);
    expect(vMid).toBeGreaterThan(vEnd);
  });
  it('本体: 消え切る→居ない間は見えない→現れて戻る / 偽物: 現れる前は0・現れ切ると90%・投げ終わりで0', () => {
    const tm = planTrinityTimes(0, JBD.trinity, 1000);
    expect(trinityBodyPose(tm, 0, JBD.trinity).alpha).toBeCloseTo(1, 6);
    expect(trinityBodyPose(tm, tm.hideAt, JBD.trinity).alpha).toBeCloseTo(0, 6);
    expect(trinityBodyPose(tm, tm.appearAt - 1, JBD.trinity).alpha).toBe(0);
    expect(trinityBodyPose(tm, tm.shownAt, JBD.trinity).alpha).toBeCloseTo(1, 6);
    expect(trinityClonePose(tm, tm.appearAt - 1, JBD.trinity).alpha).toBe(0);
    expect(trinityClonePose(tm, tm.shownAt + 10, JBD.trinity).alpha).toBeCloseTo(JBD.trinity.cloneAlpha, 6);
    const done = { ...tm, fadeOutAt: tm.fireAt };
    expect(trinityClonePose(done, tm.fireAt + JBD.trinity.cloneFadeMs, JBD.trinity).alpha).toBeCloseTo(0, 6);
    // 偽物の消え: 縮みは0.85まで・中心と反対へ流れる量(drift)は0→1
    const end = trinityClonePose(done, tm.fireAt + JBD.trinity.cloneFadeMs, JBD.trinity);
    expect(end.scale).toBeCloseTo(0.85, 6);
    expect(end.drift).toBeCloseTo(1, 6);
    expect(trinityClonePose(done, tm.fireAt, JBD.trinity).drift).toBe(0);
  });
  it('当たらない間=絵の濃さが0.5を切ってから、現れて0.5を超えるまで(見えているのに当たらない/見えないのに当たる、を作らない)', () => {
    const tm = planTrinityTimes(0, JBD.trinity, 1000);
    const w = trinityPhasedWindow(tm, JBD.trinity);
    expect(trinityBodyPose(tm, w.from, JBD.trinity).alpha).toBeCloseTo(0.5, 6);
    expect(trinityBodyPose(tm, w.to, JBD.trinity).alpha).toBeCloseTo(0.5, 6);
    expect(trinityBodyPose(tm, w.from - 5, JBD.trinity).alpha).toBeGreaterThan(0.5);
    expect(trinityBodyPose(tm, w.to + 5, JBD.trinity).alpha).toBeGreaterThan(0.5);
  });
});

describe('三位の槍: 抽選(体力100%から・CD明けだけ・先振りは新技共通の確率)', () => {
  it('CD中は出ない(既存の配分のまま)', () => {
    expect(pickJibrilMove(1, 400, false, () => 0, false)).toBe('lantern');
  });
  it('CD明けなら Phase1(体力100%)からでも出る', () => {
    expect(pickJibrilMove(1, 400, false, () => 0, true)).toBe('trinity');
  });
  it('近くても遠くても同じ確率(新技共通の先振り)で出る', () => {
    const r = NEW_MOVE_PRE_ROLL_CHANCE - 0.01;
    expect(pickJibrilMove(1, 400, false, () => r, true)).toBe('trinity');
    expect(pickJibrilMove(1, 100, false, () => r, true)).toBe('trinity');
    expect(pickJibrilMove(1, 100, false, () => NEW_MOVE_PRE_ROLL_CHANCE, true)).not.toBe('trinity');
  });
  it('直前が三位の槍なら先に振らない', () => {
    expect(pickJibrilMove(1, 400, false, () => 0, true, { lastWasSame: true, sinceLastUseMs: 1000 })).toBe('lantern');
  });
  it('聖別が撃てる時は聖別が先(密着帯の専用技を奪わない)。ただし18秒出ていない三位の槍は必ず出る', () => {
    expect(pickJibrilMove(2, 100, true, () => 0, true)).toBe('consecrate');
    expect(pickJibrilMove(2, 100, true, () => 0.99, true, { lastWasSame: false, sinceLastUseMs: NEW_MOVE_FORCE_AFTER_MS })).toBe('trinity');
  });
  it('CDは10秒', () => {
    expect(JBD.trinity.cdMs).toBe(10000);
  });
});
