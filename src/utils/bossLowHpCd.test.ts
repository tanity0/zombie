// ★ボス級: 体力が半分を切ったら行動のクールダウンを7割に(社長指示2026-11-30)。
import { describe, it, expect, beforeEach } from 'vitest';
import { bossLowHpCdMult, BOSS_LOW_HP_CD_MULT, BOSS_LOW_HP_FRAC, bossLowHpCrossing, bossNeutralUntil } from './bossLowHpCd';
import { BOSS_NEUTRAL_CASTLE_MS } from './bossRebuild';
import {
  runAngelBossTick, createAngelBossState, NOOP_ANGEL_SFX, requestAngelMovePlay, clearAngelPlayback,
} from './angelBossTick';
import { runIdolTick, createIdolTickState, NOOP_IDOL_SFX, requestIdolLeapPlay, clearIdolPlayback } from './idolTick';
import { IDOL_TUNING } from './idolScript';
import { useGameStore } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import type { EnemyType } from '../types/game';

const at = (type: EnemyType, health: number, maxHealth = 1000) => ({ type, health, maxHealth });

describe('bossLowHpCdMult — 50%未満だけ0.7', () => {
  it('値', () => {
    expect(BOSS_LOW_HP_FRAC).toBe(0.5);
    expect(BOSS_LOW_HP_CD_MULT).toBe(0.7);
  });
  it('50%ちょうどは1(「切ったら」=未満)', () => {
    expect(bossLowHpCdMult(at('skadi', 500))).toBe(1);
  });
  it('50%未満は0.7', () => {
    expect(bossLowHpCdMult(at('skadi', 499))).toBe(0.7);
    expect(bossLowHpCdMult(at('thor', 1))).toBe(0.7);
  });
  it('50%より上は1', () => {
    expect(bossLowHpCdMult(at('skadi', 501))).toBe(1);
    expect(bossLowHpCdMult(at('skadi', 1000))).toBe(1);
  });
  it('ボス級の各系統が対象(裏ボス・城ボス・天使・フィル・偶像・賞金首・変異体)', () => {
    for (const t of ['mimir', 'jormungand', 'skadi', 'thor', 'idol', 'giantbat', 'miguel', 'jibril', 'rafi', 'uri', 'suriel', 'acrasiel',
      'phillboss', 'bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko', 'mutant-hero', 'mutant-wraith'] as const) {
      expect(bossLowHpCdMult(at(t, 100)), t).toBe(0.7);
    }
  });
  it('雑魚・強個体(パンプキン/研究所ゾンビ3など)には掛けない', () => {
    for (const t of ['zombie', 'skeleton', 'bat', 'werewolf', 'pumpkin', 'lab-zombie-3', 'driller', 'logger'] as const) {
      expect(bossLowHpCdMult(at(t, 1)), t).toBe(1);
    }
  });
  it('最大体力0は1(割らない)', () => {
    expect(bossLowHpCdMult(at('skadi', 0, 0))).toBe(1);
  });
});

const DT = 1000 / 60;

describe('ストアを動かす: 天使(ミゲル)は半分を切ると次の技までの待ちが7割', () => {
  beforeEach(() => { clearAngelPlayback(); });
  /** 払いを1回だけ再生し、chase へ戻った瞬間の「次の行動まで」の長さを測る。 */
  const neutralAfterHarai = (healthFrac: number): number => {
    useGameStore.getState().resetGame('assault');
    const e = spawnEnemyAt('miguel', 0, -200, 0);
    e.fromEvent = true; e.dormant = false; e.fixed = false;
    e.bossState = 'chase'; e.bossPhase = 1;
    e.bossNextActionAt = Number.MAX_SAFE_INTEGER;
    e.homeX = 0; e.homeY = 0;
    e.maxHealth = 100000; e.health = 100000 * healthFrac;
    useGameStore.setState(s => ({
      enemies: [e], projectiles: [], pumpkinBlasts: [], bossFires: [], acrasielSpears: [],
      player: { ...s.player, x: 0, y: 0, health: 1e9, maxHealth: 1e9 },
    }));
    const st = createAngelBossState();
    let gt = 0;
    requestAngelMovePlay('mg-harai', { solo: false, loop: false });
    let left = false;
    for (let i = 0; i < 2000; i++) {
      gt += DT;
      useGameStore.setState({ gameTime: gt });
      runAngelBossTick(st, gt, DT / 1000, 1, NOOP_ANGEL_SFX, () => {});
      const b = useGameStore.getState().enemies[0];
      if (b.bossState !== 'chase') left = true;
      else if (left) return (b.bossNextActionAt ?? 0) - gt;
    }
    throw new Error('払いが終わらなかった');
  };
  it('50%以上 → 台帳の待ちそのまま / 50%未満 → 0.7倍', () => {
    const full = neutralAfterHarai(1);
    const low = neutralAfterHarai(0.4);
    expect(full).toBeGreaterThan(0);
    expect(low / full).toBeCloseTo(0.7, 2);
    expect(neutralAfterHarai(0.5)).toBeCloseTo(full, 6);
  });
});

describe('ストアを動かす: 偶像は半分を切ると大ジャンプの CD が7割', () => {
  beforeEach(() => { clearIdolPlayback(); });
  const leapCd = (healthFrac: number): number => {
    useGameStore.getState().resetGame('assault');
    const e = spawnEnemyAt('idol', 0, -250, 0);
    e.fromEvent = true; e.dormant = false; e.bossState = 'chase'; e.bossPhase = 1;
    e.bossNextActionAt = Number.MAX_SAFE_INTEGER;
    e.maxHealth = 100000; e.health = 100000 * healthFrac;
    useGameStore.setState(s => ({
      enemies: [e], projectiles: [], pumpkinBlasts: [], escorts: [],
      player: { ...s.player, x: 0, y: 0, health: 1e9, maxHealth: 1e9 },
    }));
    const st = createIdolTickState();
    const gt = 1000;
    useGameStore.setState({ gameTime: gt });
    requestIdolLeapPlay({ solo: true });
    runIdolTick(useGameStore.getState().enemies[0], st, gt, DT / 1000, 1, NOOP_IDOL_SFX, false, () => {});
    return st.leapReadyAt - gt;
  };
  it('50%以上 → そのまま / 50%未満 → 0.7倍', () => {
    expect(leapCd(1)).toBeCloseTo(IDOL_TUNING.leap.cooldownMs, 6);
    expect(leapCd(0.3)).toBeCloseTo(IDOL_TUNING.leap.cooldownMs * 0.7, 6);
  });
});

describe('城ボスの技と技の間(BOSS_NEUTRAL_CASTLE_MS)にも7割(監査 A-1)', () => {
  it('bossNeutralUntil: 50%以上はそのまま・未満は0.7倍', () => {
    expect(bossNeutralUntil(at('giantbat', 1000), 100, BOSS_NEUTRAL_CASTLE_MS)).toBe(100 + BOSS_NEUTRAL_CASTLE_MS);
    expect(bossNeutralUntil(at('giantbat', 400), 100, BOSS_NEUTRAL_CASTLE_MS)).toBeCloseTo(100 + BOSS_NEUTRAL_CASTLE_MS * 0.7, 6);
  });
  it('gameStore の城ボスの3か所が全部 bossNeutralUntil を通る(生の「gameTime + BOSS_NEUTRAL_CASTLE_MS」が残っていない)', () => {
    const src = Object.values(import.meta.glob<string>(['../store/gameStore.ts'], { query: '?raw', import: 'default', eager: true }))[0];
    expect(src.match(/gameTime \+ BOSS_NEUTRAL_CASTLE_MS\b/g) ?? []).toHaveLength(0);
    expect(src.match(/bossNeutralUntil\(enemy, gameTime, BOSS_NEUTRAL_CASTLE_MS\)/g) ?? []).toHaveLength(3);
  });
});

describe('bossLowHpCrossing — 半分を跨いだ瞬間だけ合図', () => {
  it('上→下へ跨いだフレームだけ crossed', () => {
    expect(bossLowHpCrossing(false, at('skadi', 600))).toEqual({ on: false, crossed: false });
    expect(bossLowHpCrossing(false, at('skadi', 499))).toEqual({ on: true, crossed: true });
    expect(bossLowHpCrossing(true, at('skadi', 400))).toEqual({ on: true, crossed: false });
    expect(bossLowHpCrossing(undefined, at('skadi', 400))).toEqual({ on: true, crossed: true });
  });
  it('回復して戻った時は合図なし・雑魚は常に off', () => {
    expect(bossLowHpCrossing(true, at('skadi', 700))).toEqual({ on: false, crossed: false });
    expect(bossLowHpCrossing(false, at('zombie', 1))).toEqual({ on: false, crossed: false });
  });
});
