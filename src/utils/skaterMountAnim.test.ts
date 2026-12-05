import { describe, it, expect } from 'vitest';
import {
  skaterMountPose, skaterMountClock, skaterMountBoardX, skaterMountLandSfxDue,
  SKATER_MOUNT_ANIM_MS, SKATER_MOUNT_TAKEOFF_MS, SKATER_MOUNT_CROUCH_MS, SKATER_MOUNT_HOP_H_K, SKATER_MOUNT_LOOP_PERIOD_MS,
  SKATER_MOUNT_BOARD_FALL_MS, SKATER_MOUNT_BOARD_REST_MS, SKATER_MOUNT_SETTLE_MS, SKATER_MOUNT_AHEAD_K, SKATER_MOUNT_LOOP,
} from './skaterMountAnim';

// ★スケボーに乗る動き(社長指示2026-12-04「スケボーが目の前に現れて小ジャンプして乗る動きにして」)。描画だけの純関数。
const at = (t: number) => skaterMountPose(t);
describe('スケボーに乗る動き', () => {
  it('着地は 420ms 前後。跳ねは体の高さ×0.35', () => {
    expect(SKATER_MOUNT_ANIM_MS).toBeGreaterThanOrEqual(380);
    expect(SKATER_MOUNT_ANIM_MS).toBeLessThanOrEqual(460);
    expect(SKATER_MOUNT_HOP_H_K).toBeCloseTo(0.35);
  });
  it('板は上から落ちる(重力で加速)→地面で1回跳ね返る→止まる。出た瞬間から見える(落ち始めだけ α を立ち上げる)', () => {
    expect(at(0).boardDropK).toBe(1);
    const d1 = at(30).boardDropK - at(60).boardDropK, d2 = at(110).boardDropK - at(140).boardDropK;
    expect(d2).toBeGreaterThan(d1); // 落ちるほど速い
    expect(at(SKATER_MOUNT_BOARD_FALL_MS).boardDropK).toBeCloseTo(0);
    const mid = (SKATER_MOUNT_BOARD_FALL_MS + SKATER_MOUNT_BOARD_REST_MS) / 2;
    expect(at(mid).boardDropK).toBeGreaterThan(0.05); // 跳ね返り
    expect(at(mid).boardDropK).toBeLessThan(0.5);
    for (let t = SKATER_MOUNT_BOARD_REST_MS; t < SKATER_MOUNT_ANIM_MS; t += 10) expect(at(t).boardDropK).toBe(0);
    expect(at(60).boardAlpha).toBe(1);
  });
  it('板は世界に置かれたまま。跳ねの後半だけ足元へ収め、着地で足元', () => {
    for (let t = 0; t <= SKATER_MOUNT_TAKEOFF_MS + 60; t += 10) expect(at(t).boardFollowK).toBe(0);
    expect(at(SKATER_MOUNT_ANIM_MS).boardFollowK).toBe(1);
  });
  it('踏み切りの前に沈む(溜め)。跳ねは上がって減速→下りて加速。着地で沈んで戻り、板も沈んで傾いて戻る', () => {
    expect(at(SKATER_MOUNT_TAKEOFF_MS - SKATER_MOUNT_CROUCH_MS - 1).bodySinkK).toBe(0);
    expect(at(SKATER_MOUNT_TAKEOFF_MS - 1).bodySinkK).toBeGreaterThan(0.9);
    expect(at(SKATER_MOUNT_TAKEOFF_MS - 1).hopK).toBe(0);
    const hs: number[] = [];
    for (let t = SKATER_MOUNT_TAKEOFF_MS; t < SKATER_MOUNT_ANIM_MS; t++) hs.push(at(t).hopK);
    const peak = Math.max(...hs);
    expect(peak).toBeGreaterThan(0.99);
    const ip = hs.indexOf(peak);
    const dv = hs.slice(1).map((h, i) => h - hs[i]);
    expect(dv[2]).toBeGreaterThan(dv[ip - 3]);
    expect(Math.abs(dv[dv.length - 2])).toBeGreaterThan(Math.abs(dv[ip + 3]));
    const land = at(SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS * 0.3);
    expect(land.landK).toBeGreaterThan(0.9);
    expect(land.bodySinkK).toBeGreaterThan(0.9);
    expect(at(SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS - 1).landK).toBeLessThan(0.05);
  });
  it('動きが終わったら普段の乗車の絵(跳ねない・沈まない・板は足元)。乗っていない(-1)も同じ', () => {
    for (const t of [SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS, 5000, -1, NaN]) {
      const p = at(t);
      expect(p.active).toBe(false);
      expect(p.hopK + p.bodySinkK + p.landK + p.boardDropK).toBe(0);
      expect(p.boardFollowK).toBe(1);
    }
  });
  it('板を置く X は進む向きの横の前(体幅×下限)。速ければ着地までに進む分だけ先', () => {
    expect(skaterMountBoardX(100, 1, 0, 40)).toBeCloseTo(100 + 40 * SKATER_MOUNT_AHEAD_K);
    expect(skaterMountBoardX(100, -1, 0, 40)).toBeCloseTo(100 - 40 * SKATER_MOUNT_AHEAD_K);
    expect(skaterMountBoardX(100, 1, 500, 40)).toBeCloseTo(100 + 500 * SKATER_MOUNT_ANIM_MS / 1000);
    expect(skaterMountBoardX(100, 1, -500, 40)).toBeCloseTo(100 + 40 * SKATER_MOUNT_AHEAD_K); // 逆向きの速さは見込まない
  });
  it('時計: 普段は乗ってからの時間。DEV の繰り返しは周期で巻き戻る(テストでは繰り返しは切れている)', () => {
    expect(SKATER_MOUNT_LOOP).toBe(false);
    expect(skaterMountClock(5000, 1000, false)).toEqual({ elapsed: 4000, cycle: 0 });
    expect(skaterMountClock(1000 + SKATER_MOUNT_LOOP_PERIOD_MS + 50, 1000, true)).toEqual({ elapsed: 50, cycle: 1 });
    expect(SKATER_MOUNT_LOOP_PERIOD_MS).toBeGreaterThan(SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS + 300);
  });
  it('着地の音は1回の着地で1度だけ', () => {
    expect(skaterMountLandSfxDue(SKATER_MOUNT_ANIM_MS - 1, 'a', null)).toBe(false);
    expect(skaterMountLandSfxDue(SKATER_MOUNT_ANIM_MS + 5, 'a', null)).toBe(true);
    expect(skaterMountLandSfxDue(SKATER_MOUNT_ANIM_MS + 20, 'a', 'a')).toBe(false);
    expect(skaterMountLandSfxDue(SKATER_MOUNT_ANIM_MS + 5, 'b', 'a')).toBe(true);
    expect(skaterMountLandSfxDue(SKATER_MOUNT_ANIM_MS + SKATER_MOUNT_SETTLE_MS, 'c', null)).toBe(false);
  });
});
