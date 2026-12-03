// FEEL_LAB — 手触り実験室だけに残す C 傾き(utils/feelLabCamera)のテスト。A/B/D と後掛けの式は utils/battleCamera.test.ts。
import { describe, it, expect } from 'vitest';
import { FEEL_CAM, FEEL_ROLL, rollEnv, rollRestartOk, ROLL_TOTAL_MS } from './feelLabCamera';
import { BATTLE_CAM } from './battleCamera';

describe('feelLabCamera: C 傾き', () => {
  it('傾き: 0 から始まり rollInMs で山(わずかに行き過ぎ)→ 0 へ。途中で跳ばない', () => {
    expect(rollEnv(0)).toBe(0);
    expect(rollEnv(ROLL_TOTAL_MS)).toBe(0);
    let max = 0, prev = 0, maxStep = 0;
    for (let t = 0; t <= ROLL_TOTAL_MS; t += 4) {
      const v = rollEnv(t);
      max = Math.max(max, v);
      maxStep = Math.max(maxStep, Math.abs(v - prev));
      prev = v;
    }
    expect(max).toBeGreaterThan(1.03);
    expect(max).toBeLessThan(1.12);
    expect(maxStep).toBeLessThan(0.12); // 4ms ごとの変化が小さい=慣性(瞬間の跳びが無い)
    expect(rollEnv(FEEL_ROLL.rollInMs - 1e-6)).toBeCloseTo(1 + FEEL_ROLL.rollOvershoot, 4); // 山のつなぎ目で連続
    expect(rollEnv(FEEL_ROLL.rollInMs)).toBeCloseTo(1 + FEEL_ROLL.rollOvershoot, 6);
    expect(rollEnv(2) - rollEnv(0)).toBeLessThan(rollEnv(6) - rollEnv(4)); // 静止から加速して始まる
  });
  it('傾きの始め直しは間を空ける', () => {
    expect(rollRestartOk(1000, 1000 - FEEL_ROLL.rollMinGapMs)).toBe(true);
    expect(rollRestartOk(1000, 1000 - FEEL_ROLL.rollMinGapMs + 1)).toBe(false);
  });
  it('傾きの始め直しは間を空ける', () => {
    expect(rollRestartOk(1000, 1000 - FEEL_ROLL.rollMinGapMs)).toBe(true);
    expect(rollRestartOk(1000, 1000 - FEEL_ROLL.rollMinGapMs + 1)).toBe(false);
  });
  it('実験室の値の表は本編へ採用した値をそのまま含む', () => {
    expect(FEEL_CAM.driftSwayFrac).toBe(BATTLE_CAM.driftSwayFrac);
    expect(FEEL_CAM.showZoom).toBe(BATTLE_CAM.showZoom);
    expect(FEEL_CAM.rollPeakDeg).toBe(FEEL_ROLL.rollPeakDeg);
  });
});
