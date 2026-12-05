import { describe, it, expect } from 'vitest';
import type { EnemyType } from '../types/game';
import { isUraBossForSepia, uraBossFightNow, deepSepiaMult } from './deepZoneSepia';
import { bossEngagementDistancePx } from './bossEngagement';

const mk = (type: string, x: number, y: number, dormant?: boolean) =>
  ({ type: type as EnemyType, x, y, width: 0, height: 0, dormant });

describe('深層セピア: 裏ボス戦の間は掛けない', () => {
  it('裏ボス=ミーミル/ヨルムンガンド/スカディ/トール/偶像。天使・城ボス・賞金首は含まない', () => {
    for (const t of ['mimir', 'jormungand', 'skadi', 'thor', 'idol']) expect(isUraBossForSepia(t as EnemyType), t).toBe(true);
    for (const t of ['miguel', 'giantbat', 'phillboss', 'bounty-melee', 'reaper', 'zombie']) expect(isUraBossForSepia(t as EnemyType), t).toBe(false);
  });

  it('交戦中の旗が立っていて、裏ボスが交戦距離内に居る時だけ true', () => {
    expect(uraBossFightNow([mk('mimir', 300, 0)], 0, 0, true)).toBe(true);
    expect(uraBossFightNow([mk('mimir', 300, 0)], 0, 0, false)).toBe(false); // 交戦前(旗が立っていない)
  });

  it('休眠中の裏ボス・遠くの裏ボス・裏ボス以外のボスとの交戦では false', () => {
    expect(uraBossFightNow([mk('idol', 100, 0, true)], 0, 0, true)).toBe(false);
    const far = bossEngagementDistancePx('thor', true) + 50;
    expect(uraBossFightNow([mk('thor', far, 0)], 0, 0, true)).toBe(false);
    expect(uraBossFightNow([mk('giantbat', 100, 0), mk('thor', far, 0)], 0, 0, true)).toBe(false);
  });

  it('係数: 裏ボス戦は0、それ以外は隠しPOIの係数のまま', () => {
    expect(deepSepiaMult(1, true)).toBe(0);
    expect(deepSepiaMult(0.4, true)).toBe(0);
    expect(deepSepiaMult(1, false)).toBe(1);
    expect(deepSepiaMult(0.4, false)).toBe(0.4);
  });
});
