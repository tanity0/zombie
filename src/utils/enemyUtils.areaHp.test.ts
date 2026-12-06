// 社長指示2026-12-06「エリア1 1から1.5 / エリア2 1.5から2 / エリア3 2から2.5 / エリア4 2.5から3 / エリア5 4.5から5」「5分後がそれで」「10分後はさらに上」。
import { describe, it, expect } from 'vitest';
import { areaHpBase, AREA_HP_START, AREA_HP_TIME_ADD, AREA_HP_TIME_FULL_MS } from './enemyUtils';

describe('区域ごとの体力の倍率(開始値 → 5分で +0.5 → 10分で +1.0・以降据え置き)', () => {
  it('0分・5分・10分の値', () => {
    expect(AREA_HP_START).toEqual([1.0, 1.5, 2.0, 2.5, 4.5]);
    expect(AREA_HP_TIME_ADD).toBe(1.0);
    expect(AREA_HP_TIME_FULL_MS).toBe(600000);
    expect([0, 1, 2, 3, 4].map(a => areaHpBase(a, 0))).toEqual([1.0, 1.5, 2.0, 2.5, 4.5]);
    [0, 1, 2, 3, 4].forEach((a, i) => expect(areaHpBase(a, 300000)).toBeCloseTo([1.5, 2.0, 2.5, 3.0, 5.0][i], 9));
    expect([0, 1, 2, 3, 4].map(a => areaHpBase(a, 600000))).toEqual([2.0, 2.5, 3.0, 3.5, 5.5]);
  });
  it('10分以降は据え置き・区域の差は残る・範囲外の区域は端に丸める', () => {
    expect(areaHpBase(2, 30 * 60000)).toBe(3.0);
    expect(areaHpBase(3, 30 * 60000) - areaHpBase(0, 30 * 60000)).toBeCloseTo(1.5, 9);
    expect(areaHpBase(9, 0)).toBe(4.5);
    expect(areaHpBase(-1, 0)).toBe(1.0);
  });
});
