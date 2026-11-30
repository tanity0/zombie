import { describe, expect, it } from 'vitest';
import { counterChip, type PostureChip } from './postureChip';
// ★テスト用の削り(research/dps-sim/POSTURE_SPEC.md): 旧 'counter'(20%)=重み4のカウンター / 旧 'heavy'(10%)=攻撃10%。
const C20: PostureChip = counterChip(4, 'test-counter');
const A10: PostureChip = { pct: 10, family: 'attack', src: 'test-attack' };
const A20: PostureChip = { pct: 20, family: 'attack', src: 'test-attack' };
import type { Enemy, EnemyType } from '../types/game';
import {
  applyBossPostureDamage, applyBrokenGunReward, applyBrokenMeleeFatal,
  bossPostureMax, tickBossPosture, usesPostureSystem, isStrongIndividual, POSTURE_ELITE_TYPES, BOSS_POSTURE_BREAK_MS, BOSS_POSTURE_REBREAK_LOCK_MS,
  BOSS_FATAL_DAZE_MS, parsePostureChipMult, DEFAULT_POSTURE_CHIP_MULT, keepBurstDelayedHits,
  POSTURE_CHIP_CD_MS,
} from './bossPosture';
import { spawnEnemyAt } from './enemyUtils';

// PACING_PUZZLE.md §7-11c-1: `?posturechip=<倍率>`のパース(純関数)。実際の乗算はモジュール読み込み
// 時に一度だけ確定するURL値を使うため(テスト環境はwindow未定義=常に既定1)、ここでは
// パース関数そのものだけを検算する(適用点=applyBossPostureDamageの動作は既存のテストで担保済み)。
describe('parsePostureChipMult(§7-11c-1・体勢チップ実機テストツマミ)', () => {
  it('正の数値はそのまま倍率になる', () => {
    expect(parsePostureChipMult('2')).toBe(2);
    expect(parsePostureChipMult('0.5')).toBe(0.5);
    expect(parsePostureChipMult('0')).toBe(0); // 0=完全無効化も許容(体勢が一切削れない検証用)
  });
  it('空/null/undefined/負値/NaNは既定1へフォールバック', () => {
    expect(parsePostureChipMult(null)).toBe(DEFAULT_POSTURE_CHIP_MULT);
    expect(parsePostureChipMult(undefined)).toBe(DEFAULT_POSTURE_CHIP_MULT);
    expect(parsePostureChipMult('')).toBe(DEFAULT_POSTURE_CHIP_MULT);
    expect(parsePostureChipMult('-1')).toBe(DEFAULT_POSTURE_CHIP_MULT);
    expect(parsePostureChipMult('junk')).toBe(DEFAULT_POSTURE_CHIP_MULT);
  });
});

const boss = (type: EnemyType = 'giantbat', over: Partial<Enemy> = {}): Enemy => ({
  id: 'boss', type, x: 0, y: 0, width: 100, height: 100,
  health: 1000, maxHealth: 1000, damage: 10, speed: 10, lastHit: 0,
  ...over,
} as Enemy);

describe('boss posture', () => {
  it('uses 80/100/120 maxima and five counters break every boss class', () => {
    expect(bossPostureMax({ type: 'giantbat' })).toBe(80);
    expect(bossPostureMax({ type: 'miguel' })).toBe(100);
    expect(bossPostureMax({ type: 'mimir' })).toBe(120);
    for (const type of ['giantbat', 'miguel', 'mimir'] as EnemyType[]) {
      let e = boss(type);
      for (let i = 0; i < 5; i++) {
        // ★削りのCD(社長指示2026-09-17)を跨ぐよう時間を進める(同一時刻の連打は1回しか入らない)。
        const result = applyBossPostureDamage(e, C20, 1000 + i * POSTURE_CHIP_CD_MS)!;
        e = { ...e, ...result.patch };
        expect(result.triggered).toBe(i === 4);
      }
      expect(e.bossPosture).toBe(0);
      expect(e.bossBreakRewardRemaining).toBe(250);
    }
  });

  // PACING_PUZZLE.md §6.38 v6 D-2(賞金首): パンプキン基準(60)×1.5=90。POSTURE_ELITE_TYPESには
  // 入れない(isEngageableBoss経由でusesPostureSystemが既に付く)専用if分岐。
  it('賞金首4型: max=90でPOSTURE_ELITE_TYPESには入っていない(isEngageableBoss経由でusesPostureSystem)', () => {
    for (const type of ['bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko'] as EnemyType[]) {
      expect(bossPostureMax({ type: type }), type).toBe(90);
      expect(POSTURE_ELITE_TYPES.has(type), type).toBe(false);
      expect(usesPostureSystem({ type: type }), type).toBe(true);
    }
  });

  it('locks recovery to crossed checkpoints and starts after eight seconds', () => {
    let e = boss('miguel');
    // ★削りのCDを跨ぐ(同上)。
    for (let i = 0; i < 3; i++) e = { ...e, ...applyBossPostureDamage(e, A10, i * POSTURE_CHIP_CD_MS)!.patch };
    expect(e.bossPosture).toBe(70);
    expect(e.bossPostureRecoveryCap).toBe(75);
    // ★回復の起点は「最後に削れた時刻」なので、CDを跨いだぶん後ろへずれる=そこから数える。
    const lastAt = e.bossPostureLastDamageAt!;
    expect(tickBossPosture(e, lastAt + 8001, 1)?.bossPosture).toBe(73);
    e = { ...e, bossPosture: 75 };
    expect(tickBossPosture(e, lastAt + 8998, 1)).toBeNull();
  });

  it('caps gun reward and consumes all remaining reward with a melee fatal', () => {
    const now = 500;
    const e = boss('giantbat', {
      bossPosture: 0,
      bossFullStunUntil: now + BOSS_POSTURE_BREAK_MS,
      bossBreakRewardRemaining: 30,
    });
    const gun = applyBrokenGunReward(e, 10, now)!;
    expect(gun.damage).toBe(40);
    expect(gun.patch.bossBreakRewardRemaining).toBe(0);
    const fatal = applyBrokenMeleeFatal(e, 12, now)!;
    expect(fatal.damage).toBe(90);
    expect(fatal.patch.bossFullStunUntil).toBeUndefined();
    expect(fatal.patch.bossPostureLockUntil).toBe(now + BOSS_POSTURE_REBREAK_LOCK_MS);
  });

  it('致命(紫kill)後は2秒停止してから活動再開(v0.25.3035・社長指示)', () => {
    const now = 500;
    const e = boss('giantbat', {
      bossPosture: 0,
      bossFullStunUntil: now + BOSS_POSTURE_BREAK_MS,
      bossBreakRewardRemaining: 30,
    });
    const fatal = applyBrokenMeleeFatal(e, 12, now)!;
    // 停止はstunUntil(全ボスの制御器が既に尊重する汎用フリーズ)で2秒。
    expect(fatal.patch.stunUntil).toBe(now + BOSS_FATAL_DAZE_MS);
    expect(BOSS_FATAL_DAZE_MS).toBe(2000);
    // 紫(bossFullStunUntil)は消える=停止中にもう一度致命が連鎖することはない。
    expect(fatal.patch.bossFullStunUntil).toBeUndefined();
  });

  it('紫の発火で未起爆の遅延ヒットは破棄・起爆済みの床(burst)は残す(v0.25.3037・裁定案1)', () => {
    const now = 500;
    const e = boss('giantbat', {
      bossPosture: 1,
      giantDelayedHits: [
        { x: 0, y: 0, radius: 40, fireAt: now + 800 },                                  // 未起爆→破棄
        { x: 1, y: 1, radius: 40, fireAt: now - 200, burst: true, floorUntil: now + 4000 }, // 血溜まり床→残す
      ] as Enemy['giantDelayedHits'],
    });
    const r = applyBossPostureDamage(e, C20, now)!;
    expect(r.triggered).toBe(true);
    expect(r.patch.giantDelayedHits).toHaveLength(1);
    expect(r.patch.giantDelayedHits![0].burst).toBe(true);
  });

  it('keepBurstDelayedHits: 未起爆だけ捨て・burst(床)は残す(黄スタン中断もこの1本を使う・v0.25.4081)', () => {
    // 社長報告2026-08-30「まだ技エフェクトがカウンターで残ってる。例えば城5の3連打ち」——
    // カウンター(黄スタン)の技中断が三連射の三拍目(未起爆の遅延ヒット)を残していた対策。
    const hits = [
      { x: 0, y: 0, radius: 40, bornAt: 0, fireAt: 900 },                             // 三拍目(未起爆)→破棄
      { x: 1, y: 1, radius: 40, bornAt: 0, fireAt: 100, burst: true, floorUntil: 4000 }, // 起爆済みの床→残す
    ] as NonNullable<Enemy['giantDelayedHits']>;
    const kept = keepBurstDelayedHits(hits)!;
    expect(kept).toHaveLength(1);
    expect(kept[0].burst).toBe(true);
  });
});

describe('★赤い個体=強個体(社長裁定v0.25.3547「強個体です」)', () => {
  it('赤い雑魚は体勢システムを持つ(型では持たない敵でも色で付く)', () => {
    // 赤はエリア抽選でもピークの確定枠でも同じ扱い=「2種類の赤」を作らない。
    expect(usesPostureSystem({ type: 'bat' })).toBe(false);
    expect(usesPostureSystem({ type: 'bat', colorTier: 'red' })).toBe(true);
    expect(usesPostureSystem({ type: 'zombie', colorTier: 'red' })).toBe(true);
  });

  it('★【不変条件】青・紫は雑魚のまま(体勢を持たない)', () => {
    // 色ティアのうち強個体へ上げるのは**赤だけ**。青/紫まで上げると雑魚が消える。
    for (const t of ['bat', 'skeleton', 'zombie'] as const) {
      expect(usesPostureSystem({ type: t, colorTier: 'blue' }), t).toBe(false);
      expect(usesPostureSystem({ type: t, colorTier: 'purple' }), t).toBe(false);
    }
  });

  it('赤の体勢最大値は強個体と同じ60(格ごとに1つの数字)', () => {
    expect(bossPostureMax({ type: 'bat', colorTier: 'red' })).toBe(60);
    expect(bossPostureMax({ type: 'pumpkin' })).toBe(60);
    // 赤いパンプキンでも60のまま(赤専用ティアを作っていない)。
    expect(bossPostureMax({ type: 'pumpkin', colorTier: 'red' })).toBe(60);
  });

  it('★【不変条件】ボスの体勢最大値は色で変わらない', () => {
    // 城ボス等は色が付かない(CONSTANT_STRENGTH_TYPES)が、万一付いても格が下がってはいけない。
    expect(bossPostureMax({ type: 'giantbat' })).toBe(80);
    expect(bossPostureMax({ type: 'mimir' })).toBe(120);
  });
});

describe('★宿敵=強個体(社長指示2026-11-14「宿敵化した敵は強個体化」)', () => {
  it('isStrongIndividual: 雑魚の宿敵・赤い個体・強個体の型(宿敵でも)は強個体、ただの雑魚は雑魚', () => {
    expect(isStrongIndividual({ type: 'zombie', isNamed: true })).toBe(true);
    expect(isStrongIndividual({ type: 'bat', colorTier: 'red' })).toBe(true);
    expect(isStrongIndividual({ type: 'zombie' })).toBe(false);
    expect(isStrongIndividual({ type: 'skeleton', colorTier: 'purple' })).toBe(false);
    expect(isStrongIndividual({ type: 'driller', isNamed: true })).toBe(true);
    expect(isStrongIndividual({ type: 'pumpkin' })).toBe(true);
  });

  it('雑魚の宿敵は体勢値を持ち、最大値は強個体と同じ60', () => {
    expect(usesPostureSystem({ type: 'zombie' })).toBe(false);
    expect(usesPostureSystem({ type: 'zombie', isNamed: true })).toBe(true);
    expect(bossPostureMax({ type: 'zombie', isNamed: true })).toBe(60);
    // 強個体の型の宿敵は区分が変わらない(60のまま)。
    expect(bossPostureMax({ type: 'logger', isNamed: true })).toBe(60);
  });
});

// CLAUDE.md「敵の仕様は種類(区分)で固める」(社長指示2026-08-28): 強個体区分(driller/logger)には
// 区分の仕様(体勢値)が全部付く。検収監査で未登録だった穴の補修(区分整合)。
describe('★強個体区分の体勢整合(driller/logger・区分仕様の補修)', () => {
  it('driller/loggerはpumpkin/lab-zombie-3と同じくPOSTURE_ELITE_TYPESに入っている', () => {
    expect(POSTURE_ELITE_TYPES.has('driller')).toBe(true);
    expect(POSTURE_ELITE_TYPES.has('logger')).toBe(true);
  });

  it('driller/loggerは体勢システムを持ち、最大値は既存エリートと同じ60', () => {
    expect(usesPostureSystem({ type: 'driller' })).toBe(true);
    expect(usesPostureSystem({ type: 'logger' })).toBe(true);
    expect(bossPostureMax({ type: 'driller' })).toBe(60);
    expect(bossPostureMax({ type: 'logger' })).toBe(60);
  });

  it('driller/loggerもカウンター5発で体勢が割れる(pumpkinと同じ配線に乗る)', () => {
    for (const type of ['driller', 'logger'] as EnemyType[]) {
      let e = boss(type);
      for (let i = 0; i < 5; i++) {
        // ★削りのCD(社長指示2026-09-17)を跨ぐよう時間を進める(同一時刻の連打は1回しか入らない)。
        const result = applyBossPostureDamage(e, C20, 1000 + i * POSTURE_CHIP_CD_MS)!;
        e = { ...e, ...result.patch };
        expect(result.triggered).toBe(i === 4);
      }
      expect(e.bossPosture).toBe(0);
    }
  });
});

// ★社長指示2026-09-17「体勢値について、削りに若干のCDを設ける0.3秒くらい。
// 意図は、ボスの複数弾系へカウンターすると一気に体勢値が削れるのを防ぐ」。
describe('★体勢削りのCD(POSTURE_CHIP_CD_MS)', () => {
  const boss = (over: Partial<Enemy> = {}): Enemy => ({
    ...spawnEnemyAt('mimir', 0, 0, 0), bossPosture: 120, maxHealth: 1000, ...over,
  } as Enemy);

  it('攻撃の削り(family=attack)は同じフレームに何発あっても1回ぶんしか入らない', () => {
    let e = boss();
    const t = 10_000;
    let applied = 0;
    for (let i = 0; i < 5; i++) {                       // ★同じフレームで5発ぶん当てる
      const r = applyBossPostureDamage(e, A20, t);
      if (r) { e = { ...e, ...r.patch }; applied++; }
    }
    expect(applied).toBe(1);                            // 5回ではなく1回
  });

  it('★カウンターの仲間(family=counter)は待ちで捨てず、待ちも始めない(POSTURE_SPEC §6 A1②)', () => {
    let e = boss();
    const t = 10_000;
    let applied = 0;
    for (let i = 0; i < 3; i++) {
      const r = applyBossPostureDamage(e, counterChip(1, 't'), t); // 5%×3
      if (r) { e = { ...e, ...r.patch }; applied++; }
    }
    expect(applied).toBe(3);
    expect(e.bossPostureChipCdAt).toBeUndefined();       // 待ちを始めない
    expect(e.bossPostureLastDamageAt).toBe(t);           // 回復の起点は打つ
    // カウンターの直後の攻撃の削りは待ちに掛からない
    expect(applyBossPostureDamage(e, A10, t + 1)).not.toBeNull();
  });

  it('★攻撃の削りの待ちの最中でも、カウンターは入る(ミーミルのレーザー止め・居合一閃の一閃が捨てられない)', () => {
    let e = boss();
    const t = 10_000;
    e = { ...e, ...applyBossPostureDamage(e, A10, t)!.patch };
    expect(applyBossPostureDamage(e, A10, t + 10)).toBeNull();
    expect(applyBossPostureDamage(e, C20, t + 10)).not.toBeNull();
  });

  it('★削り0%は入口で何もしない(待ちを始めない・§6 A1①)', () => {
    const e = boss();
    expect(applyBossPostureDamage(e, { pct: 0, family: 'attack', src: 'z' }, 10_000)).toBeNull();
  });

  it('CDが明ければまた削れる', () => {
    let e = boss();
    const t = 10_000;
    const a = applyBossPostureDamage(e, A20, t);
    expect(a).not.toBeNull();
    e = { ...e, ...a!.patch };
    expect(applyBossPostureDamage(e, A20, t + POSTURE_CHIP_CD_MS - 1)).toBeNull();
    expect(applyBossPostureDamage(e, A20, t + POSTURE_CHIP_CD_MS)).not.toBeNull();
  });

  it('CDで弾かれた削りは回復の起点(bossPostureLastDamageAt)を動かさない', () => {
    let e = boss();
    const t = 10_000;
    e = { ...e, ...applyBossPostureDamage(e, A20, t)!.patch };
    const at = e.bossPostureLastDamageAt;
    expect(applyBossPostureDamage(e, A20, t + 100)).toBeNull();
    expect(e.bossPostureLastDamageAt).toBe(at);         // 変わっていない
  });
});
