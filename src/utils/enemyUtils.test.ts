import { describe, it, expect } from 'vitest';
import { areaIndexForPos, isBossType, isHiddenBoss, isValidForArea, AREA_COUNT, AREA_MAX_ENEMIES, AREA_SPEED_MULT, resolveEnemyTarget, spawnEnemyAt, spawnEnemyAtWithTier, getEnemyFireProfile, generateEnemy, getEnemyBaseSize, createEnemyProjectile, getsDramaticDeath, getsDeathAttention, isFinalBossKill, usesBossCrit, aimEnemyDist2, isBountyType, corpseEligible, isArenaSweepProtected, resistsChipKnockback, isPumpkinTier, DEEP_ZONE_STRENGTH_MULT, areaStrengthBase } from './enemyUtils';
import { isEngageableBoss } from './bossEngagement';
import type { Enemy, Player, Summon, GameBounds, EnemyType } from '../types/game';
import { HIDDEN_BOSS_HEALTH } from '../config/bossHealth';
import { AREA_THRESHOLDS } from './enemyUtils'; // 世界の距離スケール(v0.25.4293)後の境界=2250/4500/7500/11250。素の値を書かない
const T = AREA_THRESHOLDS;
const DEEP_X = T[3] + 500; // 深層域の中

const mkEnemy = (x: number, y: number): Enemy =>
  ({ x, y, width: 32, height: 32 } as unknown as Enemy);
const mkPlayer = (x: number, y: number): Player =>
  ({ x, y, width: 32, height: 32 } as unknown as Player);
const mkSummon = (x: number, y: number): Summon =>
  ({ x, y, width: 24, height: 24, kind: 'normal' } as unknown as Summon);
const BOUNDS: GameBounds = { width: 800, height: 600 };

describe('areaIndexForPos', () => {
  it('returns area by radial distance from the origin', () => {
    expect(areaIndexForPos(0, 0)).toBe(0);
    expect(areaIndexForPos(T[0] - 1, 0)).toBe(0);
    expect(areaIndexForPos(T[0], 0)).toBe(1);
    expect(areaIndexForPos(0, T[1])).toBe(2);
    expect(areaIndexForPos(T[2], 0)).toBe(3);
    expect(areaIndexForPos(T[3], 0)).toBe(4);
    expect(T).toEqual([2250, 4500, 7500, 11250]); // 素 1500/3000/5000/7500 × WORLD_DIST_SCALE 1.5
  });
  it('clamps to the deepest area far out', () => {
    expect(areaIndexForPos(99999, 99999)).toBe(AREA_COUNT - 1);
  });
});

describe('AREA_MAX_ENEMIES', () => {
  it('matches the per-area cap spec (5/7/10/10/10) and covers every area', () => {
    expect(AREA_MAX_ENEMIES).toEqual([5, 7, 10, 10, 10]);
    expect(AREA_MAX_ENEMIES).toHaveLength(AREA_COUNT);
  });
});

describe('AREA_SPEED_MULT (エリア別の速さ・社長指定v0.25.2317)', () => {
  it('研究対象までは等速、デンジャー以降で 1.2 / 1.5 / 2.0 に上がる', () => {
    expect(AREA_SPEED_MULT).toEqual([1.0, 1.0, 1.2, 1.5, 2.0]);
    expect(AREA_SPEED_MULT).toHaveLength(AREA_COUNT);
  });
  it('単調非減少(深いほうが遅くなることは無い)', () => {
    for (let i = 1; i < AREA_SPEED_MULT.length; i++) {
      expect(AREA_SPEED_MULT[i]).toBeGreaterThanOrEqual(AREA_SPEED_MULT[i - 1]);
    }
  });
  it('移動速度に乗る: 深層域(area4)の個体は軍備配置(area0)の同型より速い', () => {
    // 原点=area0 / r>=7500=area4。同じ型(zombie)で比較する。
    const shallow = spawnEnemyAt('zombie', 0, 0, 0);
    const deep = spawnEnemyAt('zombie', DEEP_X, 0, 0);
    expect(deep.speed).toBeCloseTo(shallow.speed * 2.0, 5);
  });
  it('弾速に乗る: 深層域のプラント弾は軍備配置のプラント弾より速い', () => {
    const player = mkPlayer(400, 300);
    const shallow = createEnemyProjectile(spawnEnemyAt('plant', 0, 0, 0), player);
    const deep = createEnemyProjectile(spawnEnemyAt('plant', DEEP_X, 0, 0), player);
    expect(deep.speed).toBeCloseTo(shallow.speed * 2.0, 5);
  });
  it('固定強度タイプ(ジャイアントバット)はエリアで速くならない', () => {
    const shallow = spawnEnemyAt('giantbat', 0, 0, 0);
    const deep = spawnEnemyAt('giantbat', DEEP_X, 0, 0);
    expect(deep.speed).toBeCloseTo(shallow.speed, 5);
    const player = mkPlayer(400, 300);
    expect(createEnemyProjectile(deep, player).speed)
      .toBeCloseTo(createEnemyProjectile(shallow, player).speed, 5);
  });
});

describe('AREA_WEIGHT v2 (分布図再構築・DISTRIBUTION_REDESIGN.md②)', () => {
  it('never lets chaff (bat/skeleton) go extinct in deep areas (kill-flow guard)', () => {
    for (let area = 0; area < AREA_COUNT; area++) {
      expect(isValidForArea('bat', area)).toBe(true);
      expect(isValidForArea('skeleton', area)).toBe(true);
    }
  });
  it('zombie stays valid everywhere (its ratio drops deep, but never to zero)', () => {
    for (let area = 0; area < AREA_COUNT; area++) {
      expect(isValidForArea('zombie', area)).toBe(true);
    }
  });
  it('area-gated types are unchanged by the redesign (ghost/werewolf/pumpkin still absent early)', () => {
    expect(isValidForArea('ghost', 0)).toBe(false);
    expect(isValidForArea('ghost', 1)).toBe(false);
    expect(isValidForArea('werewolf', 0)).toBe(false);
    expect(isValidForArea('pumpkin', 0)).toBe(false);
    expect(isValidForArea('pumpkin', 1)).toBe(false);
    expect(isValidForArea('pumpkin', 2)).toBe(false);
  });
  it('PACING_REDESIGN.mdバッチ3完成版(Tank化): pumpkin/werewolfは全エリアで通常湧きプールから撤退(重み0)', () => {
    for (let area = 0; area < AREA_COUNT; area++) {
      expect(isValidForArea('werewolf', area), `area ${area}`).toBe(false);
      expect(isValidForArea('pumpkin', area), `area ${area}`).toBe(false);
    }
  });
});

describe('scene featured floor (DISTRIBUTION_REDESIGN.md① + PACING_REDESIGN.mdバッチ1.5 opt-in)', () => {
  // area 0 (origin): pumpkin/werewolf are normally weight-0 (isValidForArea === false).
  const area0Player = mkPlayer(0, 0);

  it('without featured, an area-gated type is never picked', () => {
    for (let i = 0; i < 200; i++) {
      const e = generateEnemy(0, area0Player, BOUNDS, undefined, null, 0, false, 0, []);
      expect(e.type).not.toBe('pumpkin');
      expect(e.type).not.toBe('werewolf');
    }
  });

  it('with featured but floorAllowed=false (gate scenes) — the floor does NOT apply, so an area-gated problem child is never picked (バッチ1.5: closes the gate-scene backdoor)', () => {
    for (let i = 0; i < 300; i++) {
      const e = generateEnemy(0, area0Player, BOUNDS, undefined, null, 0, false, 0, ['pumpkin', 'werewolf'], [], 1, false);
      expect(e.type).not.toBe('pumpkin');
      expect(e.type).not.toBe('werewolf');
    }
  });

  it('with featured AND floorAllowed=true (relief/mowdown scenes) — an area-gated type can be picked (floor bypasses the area gate)', () => {
    const types = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const e = generateEnemy(0, area0Player, BOUNDS, undefined, null, 0, false, 0, ['pumpkin'], [], 1, true);
      types.add(e.type);
    }
    expect(types.has('pumpkin')).toBe(true);
  });

  it('flags sceneSpawn on area-invalid picks (floorAllowed=true) so distance-recycle can exempt them, but not on normal picks', () => {
    let sawFlaggedPumpkin = false;
    for (let i = 0; i < 300; i++) {
      const e = generateEnemy(0, area0Player, BOUNDS, undefined, null, 0, false, 0, ['pumpkin'], [], 1, true);
      if (e.type === 'pumpkin') {
        expect(e.sceneSpawn).toBe(true);
        sawFlaggedPumpkin = true;
      } else {
        // bat/skeleton/zombie are all naturally valid in area 0 — must NOT be flagged.
        expect(e.sceneSpawn).toBeUndefined();
      }
    }
    expect(sawFlaggedPumpkin).toBe(true);
  });
});

describe('rareMult (DISTRIBUTION_REDESIGN.md③: scene/rank-driven rare-tier演出)', () => {
  // area 4 (deep) has the highest base rare rate (blue 0.12) so rareMult=0 is easy to prove absolute.
  const deepPlayer = mkPlayer(8000, 0);

  it('rareMult=0 (relief scenes) never rolls a colored (rare) enemy', () => {
    for (let i = 0; i < 300; i++) {
      const e = generateEnemy(0, deepPlayer, BOUNDS, undefined, null, 0, false, 0, [], [], 0);
      expect(e.colorTier).toBeUndefined();
    }
  });

  it('rareMult>1 (gate scenes) can still roll rare tiers (baseline unbroken)', () => {
    let sawColor = false;
    for (let i = 0; i < 400; i++) {
      const e = generateEnemy(0, deepPlayer, BOUNDS, undefined, null, 0, false, 0, [], [], 1.35);
      if (e.colorTier) sawColor = true;
    }
    expect(sawColor).toBe(true);
  });

  it('PACING_PUZZLE.md §5.15 M15: colored (rare) enemies no longer get a bigger hitbox — size stays at the base', () => {
    let sawColor = false;
    for (let i = 0; i < 400; i++) {
      const e = generateEnemy(0, deepPlayer, BOUNDS, undefined, null, 0, false, 0, [], [], 1.35);
      if (!e.colorTier) continue;
      sawColor = true;
      const base = getEnemyBaseSize(e.type);
      expect(e.width).toBe(base.width);
      expect(e.height).toBe(base.height);
    }
    expect(sawColor).toBe(true); // このテスト自体が意味を持つには最低1回は色付きを引く必要がある
  });
});

describe('resolveEnemyTarget (seeker hidden behavior)', () => {
  it('targets the player normally when not hidden', () => {
    const t = resolveEnemyTarget(mkEnemy(0, 0), mkPlayer(100, 0), [], 400);
    expect(t.hidden).toBe(false);
    expect(t.isSummon).toBe(false);
    expect(t.x).toBeCloseTo(116); // player center
  });
  it('when player hidden and no summon in range → hidden=true (no target)', () => {
    const t = resolveEnemyTarget(mkEnemy(0, 0), mkPlayer(100, 0), [], 400, true);
    expect(t.hidden).toBe(true);
  });
  it('when player hidden but a summon is in aggro range → targets the summon', () => {
    const t = resolveEnemyTarget(mkEnemy(0, 0), mkPlayer(100, 0), [mkSummon(50, 0)], 400, true);
    expect(t.hidden).toBe(false);
    expect(t.isSummon).toBe(true);
  });
});

// v0.25.2490(社長裁定「雑魚はプレイヤーを優先して狙う。守護霊に攻撃されたら守護霊に向く」)
describe('resolveEnemyTarget (mob vs ghost-ally hate rules)', () => {
  const mkGhost = (x: number, y: number): Summon =>
    ({ x, y, width: 24, height: 24, kind: 'ghost-ally' } as unknown as Summon);
  it('雑魚はゴーストが至近でも既定ではプレイヤーを狙う(既定候補から除外)', () => {
    // ゴースト(10,0)がプレイヤー(300,0)よりずっと近くても、ラッチが無ければプレイヤー狙い。
    const t = resolveEnemyTarget(mkEnemy(0, 0), mkPlayer(300, 0), [mkGhost(10, 0)], 400, false, 1000);
    expect(t.isSummon).toBe(false);
    expect(t.x).toBeCloseTo(316); // player center
  });
  it('ghostHateUntil期限内の雑魚は距離を問わずゴーストへ向く(ハードラッチ)', () => {
    const e = { ...mkEnemy(0, 0), ghostHateUntil: 6000 };
    const t = resolveEnemyTarget(e, mkPlayer(50, 0), [mkGhost(700, 0)], 400, false, 1000);
    expect(t.isSummon).toBe(true);
    expect(t.x).toBeCloseTo(712); // ghost center(aggro範囲400の外でも向く)
  });
  it('期限切れ/ゴースト不在なら通常規則(プレイヤー狙い)へ戻る', () => {
    const e = { ...mkEnemy(0, 0), ghostHateUntil: 6000 };
    const expired = resolveEnemyTarget(e, mkPlayer(50, 0), [mkGhost(700, 0)], 400, false, 7000);
    expect(expired.isSummon).toBe(false);
    const noGhost = resolveEnemyTarget(e, mkPlayer(50, 0), [], 400, false, 1000);
    expect(noGhost.isSummon).toBe(false);
    expect(noGhost.hidden).toBe(false);
  });
  it('通常召喚(kind=normal)の既存ヘイトは従来どおり(近ければ狙う)', () => {
    const t = resolveEnemyTarget(mkEnemy(0, 0), mkPlayer(300, 0), [mkSummon(50, 0)], 400, false, 1000);
    expect(t.isSummon).toBe(true);
  });
  it('ボス(giantbat)は従来どおりゴーストを候補に含める(タンク役の既存規則不変)', () => {
    const boss = { ...mkEnemy(0, 0), type: 'giantbat' as const };
    const t = resolveEnemyTarget(boss, mkPlayer(300, 0), [mkGhost(50, 0)], 400, false, 1000);
    expect(t.isSummon).toBe(true);
  });
});

describe('isBossType', () => {
  it('flags boss/elite types only', () => {
    expect(isBossType('giantbat')).toBe(true);
    expect(isBossType('pumpkin')).toBe(true);
    expect(isBossType('reaper')).toBe(true);
    expect(isBossType('zombie')).toBe(false);
    expect(isBossType('plant')).toBe(false);
  });
  it('counts the hidden bosses as bosses', () => {
    expect(isBossType('mimir')).toBe(true);
    expect(isBossType('jormungand')).toBe(true);
    expect(isBossType('thor')).toBe(true);
  });
});

// PACING_PUZZLE.md §9-7#1(社長指示 2026-08-20・「同格」述語): driller はpumpkinと全ての
// isBossType派生の特別扱いを共有する。ここに1本まとめて固定し、片方だけ直して取りこぼす事故を防ぐ。
describe('isPumpkinTier(driller の「同格」= pumpkinと完全に同じ扱いを受けること)', () => {
  it('pumpkin/driller/logger だけがtrue', () => {
    expect(isPumpkinTier('pumpkin')).toBe(true);
    expect(isPumpkinTier('driller')).toBe(true);
    expect(isPumpkinTier('logger')).toBe(true);
    expect(isPumpkinTier('giantbat')).toBe(false);
    expect(isPumpkinTier('zombie')).toBe(false);
  });

  it('isBossType: pumpkinと同じくtrue(HPバー・致命の一撃・KB耐性の入口)', () => {
    expect(isBossType('driller')).toBe(isBossType('pumpkin'));
    expect(isBossType('driller')).toBe(true);
  });

  it('usesBossCrit: pumpkinと同じくfalse(ボス式クリの半減窓に入らない=通常敵と同じく固まる)', () => {
    expect(usesBossCrit('driller')).toBe(usesBossCrit('pumpkin'));
    expect(usesBossCrit('driller')).toBe(false);
  });

  it('resistsChipKnockback: pumpkinと同じくtrue(弾の小突きノックバックで押されない)', () => {
    expect(resistsChipKnockback('driller')).toBe(resistsChipKnockback('pumpkin'));
    expect(resistsChipKnockback('driller')).toBe(true);
  });

  it('getsDeathAttention: pumpkinと同じくfalse(ウェーブ枠なので討伐のたび世界を止めない)', () => {
    expect(getsDeathAttention('driller')).toBe(getsDeathAttention('pumpkin'));
    expect(getsDeathAttention('driller')).toBe(false);
  });

  it('getsDramaticDeath: pumpkinと同じくfalse(討伐イベントごと対象外)', () => {
    expect(getsDramaticDeath({ type: 'driller' } as Enemy)).toBe(getsDramaticDeath({ type: 'pumpkin' } as Enemy));
    expect(getsDramaticDeath({ type: 'driller' } as Enemy)).toBe(false);
  });

  it('corpseEligible: pumpkinと同じくtrue(死体化の例外編入=v3704のpumpkin例外を継承)', () => {
    expect(corpseEligible({ type: 'driller' })).toBe(corpseEligible({ type: 'pumpkin' }));
    expect(corpseEligible({ type: 'driller' })).toBe(true);
  });

  it('isArenaSweepProtected: pumpkinと同じくtrue(囲い/救助イベントの一掃で残す)', () => {
    expect(isArenaSweepProtected({ type: 'driller', fixed: undefined, questTarget: undefined }))
      .toBe(isArenaSweepProtected({ type: 'pumpkin', fixed: undefined, questTarget: undefined }));
    expect(isArenaSweepProtected({ type: 'driller', fixed: undefined, questTarget: undefined })).toBe(true);
  });
});

// PACING_PUZZLE.md §14-3裁定済み#2(伐採人・logger): pumpkin/driller同様、isPumpkinTier経由で
// 同じ特別扱いを受けることを確認する(上のdrillerブロックの縮小版=述語1本で共有される保証)。
describe('isPumpkinTier(logger の「同格」= pumpkinと完全に同じ扱いを受けること)', () => {
  it('isBossType/usesBossCrit/resistsChipKnockback/getsDeathAttention はpumpkinと同じ', () => {
    expect(isBossType('logger')).toBe(isBossType('pumpkin'));
    expect(usesBossCrit('logger')).toBe(usesBossCrit('pumpkin'));
    expect(resistsChipKnockback('logger')).toBe(resistsChipKnockback('pumpkin'));
    expect(getsDeathAttention('logger')).toBe(getsDeathAttention('pumpkin'));
  });

  it('corpseEligible/isArenaSweepProtected はpumpkinと同じ', () => {
    expect(corpseEligible({ type: 'logger' })).toBe(corpseEligible({ type: 'pumpkin' }));
    expect(isArenaSweepProtected({ type: 'logger', fixed: undefined, questTarget: undefined }))
      .toBe(isArenaSweepProtected({ type: 'pumpkin', fixed: undefined, questTarget: undefined }));
  });
});

const BOSS_TYPES: EnemyType[] = [
  'pumpkin', 'giantbat', 'reaper', 'lab-zombie-3',
  'mimir', 'jormungand', 'skadi', 'thor',
  'miguel', 'jibril', 'rafi', 'uri', 'suriel', 'acrasiel',
  'idol', 'hunter',
  // §6.38 v7(社長裁定「isBossTypeへフル編入」): 賞金首4型もisBossTypeに入ったので
  // 「全ボス型で共通の既定」を確認するこのリストにも加える(自動的に効くことの回帰網)。
  'bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko',
];

describe('boss defeat cinematic eligibility', () => {
  it('routes every boss type through the shared crumble death path (pumpkinを除く)', () => {
    for (const type of BOSS_TYPES) {
      // v0.25.3168(社長指示): pumpkin は「厳密にはボスではない」ので討伐イベントごと対象外。
      // 2026-10-10(社長「はい」): lab-zombie-3(研究所レベル3)も強個体=同じく対象外。
      expect(getsDramaticDeath({ type } as Enemy), type).toBe(type !== 'pumpkin' && type !== 'lab-zombie-3');
    }
    expect(getsDramaticDeath({ type: 'zombie' } as Enemy)).toBe(false);
  });
});

describe('getsDeathAttention (討伐時の時間停止+カメラ寄り・社長指示v0.25.2879)', () => {
  it('★pumpkin だけ出さない。ウェーブで何度も倒す相手なので毎回止めない', () => {
    expect(getsDeathAttention('pumpkin')).toBe(false);
  });

  it('★lab-zombie-3(研究所レベル3)も出さない。強個体であってボスではない(社長指示2026-10-10)', () => {
    expect(getsDeathAttention('lab-zombie-3')).toBe(false);
  });

  it('pumpkin・lab-zombie-3 以外のボスは従来どおり全員出す', () => {
    for (const type of BOSS_TYPES) {
      if (type === 'pumpkin' || type === 'lab-zombie-3') continue;
      expect(getsDeathAttention(type), type).toBe(true);
    }
  });

  it('雑魚は元から対象外', () => {
    for (const type of ['zombie', 'bat', 'skeleton', 'plant', 'ghost'] as EnemyType[]) {
      expect(getsDeathAttention(type), type).toBe(false);
    }
  });

  // ★v0.25.3168(社長指示「パンプキンは厳密にはボスではないので討伐イベントいらない」):
  // 旧v0.25.2879は「時間停止+カメラ寄りだけ外し、崩壊/バナーは残す」だったが、**残りも不要**という裁定。
  it('★pumpkin は討伐イベントごと対象外(崩壊/バナー/閃光/シェイク/スローを出さない)', () => {
    expect(getsDramaticDeath({ type: 'pumpkin' } as Enemy)).toBe(false);
  });
  it('★lab-zombie-3 も討伐イベントごと対象外。代わりに通常敵と同じ死体吹き飛び(パッと消えない)', () => {
    expect(getsDramaticDeath({ type: 'lab-zombie-3' } as Enemy)).toBe(false);
    expect(corpseEligible({ type: 'lab-zombie-3' })).toBe(true);
    expect(corpseEligible({ type: 'lab-zombie-3', isNamed: true })).toBe(false);
  });
  it('ただしネームド/クエスト対象なら演出は残る(型だけで切らない)', () => {
    expect(getsDramaticDeath({ type: 'pumpkin', isNamed: true } as Enemy)).toBe(true);
    expect(getsDramaticDeath({ type: 'pumpkin', questTarget: true } as Enemy)).toBe(true);
  });
});

// PACING_PUZZLE.md §6.38 v7(社長裁定2026-08-15「改めて城ボスをコピーして作り直して」): 賞金首4型を
// isBossTypeへフル編入(v6 A-5の個別代理登録=isBountyTypeを都度足す方式は撤去=このテストが更新元)。
describe('isBountyType / 賞金首のisBossTypeフル編入(§6.38 v7)', () => {
  const BOUNTY_TYPES: EnemyType[] = ['bounty-ranged', 'bounty-melee', 'bounty-balance', 'bounty-maiko'];
  it('★v7: isBossTypeに入る(v6 A「入らない」から反転)', () => {
    for (const type of BOUNTY_TYPES) expect(isBossType(type), type).toBe(true);
  });
  it('isBountyTypeは4型だけtrue(型集合そのものは不変)', () => {
    for (const type of BOUNTY_TYPES) expect(isBountyType(type), type).toBe(true);
    expect(isBountyType('zombie')).toBe(false);
    expect(isBountyType('pumpkin')).toBe(false);
  });
  // 以下はisBossType編入により**自動的に**同じ結論になることの固定(個別のisBountyType特例は撤去済み)。
  it('getsDramaticDeath=入れる(isBossType && type!==pumpkinで自動的にtrue)', () => {
    for (const type of BOUNTY_TYPES) expect(getsDramaticDeath({ type } as Enemy), type).toBe(true);
  });
  it('corpseEligible=除外(!isBossTypeで自動的にfalse)', () => {
    for (const type of BOUNTY_TYPES) expect(corpseEligible({ type }), type).toBe(false);
  });
  it('corpseEligible: pumpkinだけボス型でも死体化の対象(v0.25.3704・討伐イベント無しの隙間でパッと消えていた)', () => {
    expect(corpseEligible({ type: 'pumpkin' })).toBe(true);
    expect(corpseEligible({ type: 'pumpkin', isNamed: true })).toBe(false);  // 宿敵化は劇的死亡側=死体化しない
    expect(corpseEligible({ type: 'giantbat' })).toBe(false);
    expect(corpseEligible({ type: 'zombie' })).toBe(true);
  });
  it('isArenaSweepProtected=保護(こちらは個別登録のまま=isBossType非依存・不変)', () => {
    for (const type of BOUNTY_TYPES) {
      expect(isArenaSweepProtected({ type, fixed: false, questTarget: false }), type).toBe(true);
    }
  });
  it('usesBossCrit=trueになる(クリは移動半減窓を受ける・雑魚と同じ5秒完全気絶ではなくなる=旧FB8の根治)', () => {
    for (const type of BOUNTY_TYPES) expect(usesBossCrit(type), type).toBe(true);
  });
  // isScoreBoss(gameStore.ts内のprivate関数・bossKills集計の母数)はgiantbat/mimir/jormungand/skadi/
  // thor/hunterのみを直接列挙した独立リストでisBossTypeを参照しない。賞金首がisBossTypeに入っても
  // 無関係=維持リストの「isScoreBossに入れない」はコード変更なしで既に満たされている
  // (private関数のためこのテストファイルからは直接検証できない=実装ログに確認結果を記録)。
  it('isEngageableBoss/isGhostEligibleBossは既存どおり独立(isBossType非依存=v3以来不変)', () => {
    for (const type of BOUNTY_TYPES) {
      expect(isEngageableBoss(type), type).toBe(true); // v3から変更なし
    }
  });
});

// ★社長指示v0.25.3169「パンプキン、クリティカルもちゃんと固まるように。紫は無い。ボスでは無いので。
// 研究所レベル3も同じく」。ボス式クリ(固まらず移動半減)は**紫へ向かう読み合いとセット**の設計なので、
// 紫にならないこの2体には適用しない=通常敵と同じ「クリ=固まる」に戻す。
describe('usesBossCrit (クリをボス式で受ける型・社長指示v0.25.3169)', () => {
  it('★pumpkin / lab-zombie-3 は isBossType でも「ボス式クリ」の対象外=クリで固まる', () => {
    expect(isBossType('pumpkin')).toBe(true);
    expect(isBossType('lab-zombie-3')).toBe(true);
    expect(usesBossCrit('pumpkin')).toBe(false);
    expect(usesBossCrit('lab-zombie-3')).toBe(false);
  });

  it('その2体以外のボスは従来どおりボス式(固まらず移動半減)', () => {
    for (const type of BOSS_TYPES) {
      if (type === 'pumpkin' || type === 'lab-zombie-3') continue;
      expect(usesBossCrit(type), type).toBe(true);
    }
  });

  it('雑魚は元から対象外(通常のクリスタン)', () => {
    for (const type of ['zombie', 'bat', 'skeleton', 'plant', 'ghost'] as EnemyType[]) {
      expect(usesBossCrit(type), type).toBe(false);
    }
  });

  // ★未裁定の記録(勝手に直さないための固定): reaper / hunter も「紫にならないのにボス式クリ」で、
  // pumpkin / lab-zombie-3 と同じ形の不一致が残っている。**社長が名指ししたのはこの2体だけ**なので
  // 現状維持にしてある。動かすには社長指示が要る=このテストが番人。
  it('reaper / hunter は現状維持(名指しされていないので触らない)', () => {
    expect(isEngageableBoss('reaper')).toBe(false);
    expect(isEngageableBoss('hunter')).toBe(false);
    expect(usesBossCrit('reaper')).toBe(true);
    expect(usesBossCrit('hunter')).toBe(true);
  });
});

// ★社長指示v0.25.3170「そもそも、ボスの中心からの距離しか見てなく無い？ 当たり判定の四隅でみて」。
// 旧実装は isHiddenBoss(裏ボス4+天使6+idol)だけが最近点で、giantbat / pumpkin / lab-zombie-3 /
// hunter / reaper は**中心基準**だった=巨体の縁に立っていても射程外になる。
describe('aimEnemyDist2 (銃の照準/射程を測る距離・社長指示v0.25.3170)', () => {
  const at = (type: EnemyType, x: number, y: number, w = 60, h = 60): Enemy =>
    ({ type, x, y, width: w, height: h } as Enemy);

  it('★giantbat(城ボス)は中心ではなく当たり判定の縁で測る', () => {
    const e = at('giantbat', 0, 0);
    const cx = e.x + e.width / 2, cy = e.y + e.height / 2;
    const px = cx + 200;
    const centerDist = 200;
    const d = Math.sqrt(aimEnemyDist2(px, cy, e));
    expect(d).toBeLessThan(centerDist);            // 中心基準より必ず近い(=射程が届く)
    expect(centerDist - d).toBeGreaterThan(20);    // 帯の半幅ぶん(約38px)取り戻している
  });

  it('pumpkin / lab-zombie-3 / hunter / reaper も同じく縁で測る(旧: 中心)', () => {
    for (const type of ['pumpkin', 'lab-zombie-3', 'hunter', 'reaper'] as EnemyType[]) {
      const e = at(type, 0, 0);
      const cx = e.x + e.width / 2, cy = e.y + e.height / 2;
      const d = Math.sqrt(aimEnemyDist2(cx + 200, cy, e));
      expect(d, type).toBeLessThan(200);
    }
  });

  it('裏ボスは従来どおり生のAABBの最近点(挙動不変)', () => {
    const e = at('mimir', 0, 0, 300, 200);
    // 矩形の真横 100px → 最近点は右辺 ⇒ ちょうど100
    expect(Math.sqrt(aimEnemyDist2(400, 100, e))).toBeCloseTo(100, 5);
  });

  it('矩形の中に居るときは距離0(縁の内側=必ず射程内)', () => {
    const e = at('giantbat', 0, 0);
    expect(aimEnemyDist2(e.x + 30, e.y + 40, e)).toBe(0);
  });
});

describe('hidden boss (mimir/jormungand/skadi/thor) spec', () => {
  it('isHiddenBoss flags only the four hidden bosses', () => {
    expect(isHiddenBoss('mimir')).toBe(true);
    expect(isHiddenBoss('jormungand')).toBe(true);
    expect(isHiddenBoss('skadi')).toBe(true);
    expect(isHiddenBoss('thor')).toBe(true);
    expect(isHiddenBoss('giantbat')).toBe(false);
    expect(isHiddenBoss('reaper')).toBe(false);
  });
  it('has individually-tuned HP (社長指示), 2x giant contact damage, faster-than-giant walk speed', () => {
    // 裏ボスは hpMult を掛けず health を直接 maxHealth に(個別指定)。
    const giant = spawnEnemyAt('giantbat', 0, 0, 0);
    const mimir = spawnEnemyAt('mimir', 0, 0, 0);
    const jorm = spawnEnemyAt('jormungand', 0, 0, 0);
    const skadi = spawnEnemyAt('skadi', 0, 0, 0);
    const thor = spawnEnemyAt('thor', 0, 0, 0);
    expect(mimir.maxHealth).toBe(HIDDEN_BOSS_HEALTH.mimir);
    expect(jorm.maxHealth).toBe(HIDDEN_BOSS_HEALTH.jormungand);
    expect(skadi.maxHealth).toBe(HIDDEN_BOSS_HEALTH.skadi);
    expect(thor.maxHealth).toBe(HIDDEN_BOSS_HEALTH.thor);
    // ダメージは giant の2倍据え置き。歩行速度は社長指示で少し上げた(70→90 base)=giant より速い。
    // mimir/jormungand/skadiは同速。トールだけ社長個別指示(通常速度=プレイヤーの5/4)で別値。
    expect(jorm.damage).toBe(giant.damage * 2);
    expect(mimir.damage).toBe(giant.damage * 2);
    expect(thor.damage).toBe(giant.damage * 2);
    expect(jorm.speed).toBeGreaterThan(giant.speed);
    expect(mimir.speed).toBe(jorm.speed);
    expect(skadi.speed).toBe(jorm.speed);
    // トール: 最終速度(ENEMY_SPEED_MULT=2/3適用後)がPLAYER_BASE_SPEED(87)×5/4=108.75に近い。
    expect(thor.speed).toBeCloseTo(87 * 1.25, 0);
  });
  it('hitbox = a wide footprint strip (3x body is visual-only, decoupled in pixi)', () => {
    // 社長指示で「当たり判定=足元の四角(帯)」に変更。巨体(約3倍)の見た目は pixi の BOSS_SPRITE_FIT で
    // 描画のみ拡大し、AABB(width/height)はこの帯=接地footprint。よって幅は広いが高さは低い(平たい矩形)。
    const giant = spawnEnemyAt('giantbat', 0, 0, 0);
    const jorm = spawnEnemyAt('jormungand', 0, 0, 0);
    const mimir = spawnEnemyAt('mimir', 0, 0, 0);
    const thor = spawnEnemyAt('thor', 0, 0, 0);
    // footprint は通常ボス(giant)より広い接地幅を持つ。
    expect(jorm.width).toBeGreaterThanOrEqual(giant.width * 3); // 346 >= 180
    expect(mimir.width).toBeGreaterThanOrEqual(giant.width * 2); // 165 >= 120
    expect(thor.width).toBeGreaterThanOrEqual(giant.width * 2); // 280 >= 120
    // 帯は平たい(高さ<幅)=足元の四角であることを担保。
    expect(jorm.height).toBeLessThan(jorm.width);
    expect(mimir.height).toBeLessThan(mimir.width);
    expect(thor.height).toBeLessThan(thor.width);
  });
  it('exposes a fire profile (bullets driven by the controller)', () => {
    expect(getEnemyFireProfile(spawnEnemyAt('jormungand', 0, 0, 0))).not.toBeNull();
    expect(getEnemyFireProfile(spawnEnemyAt('mimir', 0, 0, 0))).not.toBeNull();
    expect(getEnemyFireProfile(spawnEnemyAt('thor', 0, 0, 0))).not.toBeNull();
  });
});

describe('generateEnemy chaff mix (PACING_REDESIGN.mdバッチ3.5-A)', () => {
  const player = mkPlayer(0, 0); // area 0(bat/skeleton/zombieは全エリアで重み>0)
  const draw = (mix?: { bat: number; skeleton: number; zombie: number }) =>
    generateEnemy(0, player, BOUNDS, undefined, null, 0, false, 0, [], [], 1, false, [], mix).type;

  it('with no mix, draws only from the normal area-weighted pool (bat/skeleton/zombie at area 0)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(draw());
    for (const t of seen) expect(['bat', 'skeleton', 'zombie']).toContain(t);
  });

  it('a heavily zombie-weighted mix skews the draw toward zombie far above its natural area-weight share', () => {
    const counts = { bat: 0, skeleton: 0, zombie: 0 } as Record<string, number>;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const t = draw({ bat: 5, skeleton: 5, zombie: 90 });
      if (t in counts) counts[t]++;
    }
    // 素の分布(area0: bat100*1.0, skeleton55*1.0, zombie45*0.6=27)ではzombieは最小勢力のはずが、
    // mix指定でzombie90%が支配的になる。
    expect(counts.zombie).toBeGreaterThan(counts.bat);
    expect(counts.zombie).toBeGreaterThan(counts.skeleton);
    expect(counts.zombie / N).toBeGreaterThan(0.7);
  });

  it('a bat-heavy mix roughly matches the requested ratio over many draws', () => {
    const counts = { bat: 0, skeleton: 0, zombie: 0 } as Record<string, number>;
    const N = 3000;
    for (let i = 0; i < N; i++) {
      const t = draw({ bat: 70, skeleton: 25, zombie: 5 });
      if (t in counts) counts[t]++;
    }
    expect(counts.bat / N).toBeGreaterThan(0.55); // 統計的なブレを見込んだ緩い下限(狙いは0.70)
    expect(counts.zombie / N).toBeLessThan(0.15);
  });
});

describe('isFinalBossKill — 二体構成(v0.25.3029)の最終ボス討伐判定', () => {
  it('グレン形態1の死では立たない・形態2/従来個体では立つ・イベント産は除外', () => {
    expect(isFinalBossKill({ type: 'giantbat', fromEvent: undefined, glenForm: 1 })).toBe(false);
    expect(isFinalBossKill({ type: 'giantbat', fromEvent: undefined, glenForm: 2 })).toBe(true);
    expect(isFinalBossKill({ type: 'giantbat', fromEvent: undefined, glenForm: undefined })).toBe(true); // EX/通常城ボス
    expect(isFinalBossKill({ type: 'giantbat', fromEvent: true, glenForm: undefined })).toBe(false);
    expect(isFinalBossKill({ type: 'zombie', fromEvent: undefined, glenForm: undefined })).toBe(false);
  });
});

// v0.25.3494(社長裁定・案A): 弾・爆発の小突きノックバックで押されない型。
// 事故の再発防止=「型名のベタ書きに戻ると落ちる」不変条件をここへ固定する
// (旧リストは reaper/giantbat/pumpkin の3型だけで、後から isBossType へ編入された
//  賞金首・裏ボスが漏れ、小ボスが弾1発ごとに技を中断されていた)。
describe('resistsChipKnockback(弾・爆発では押されない型)', () => {
  it('城ボス・裏ボス・賞金首・ハンター・リーパーはすべて押されない(旧リストの取りこぼしを塞ぐ)', () => {
    for (const t of ['giantbat', 'reaper', 'hunter', 'thor', 'mimir', 'skadi', 'idol',
      'bounty-ranged', 'bounty-melee', 'bounty-balance'] as EnemyType[]) {
      expect(resistsChipKnockback(t), t).toBe(true);
    }
  });
  it('パンプキンは従来どおり押されない(usesBossCritから外れているので明示で足してある)', () => {
    expect(resistsChipKnockback('pumpkin')).toBe(true);
  });
  it('通常敵と研究所レベル3は従来どおり押される(勝手に硬くしない)', () => {
    for (const t of ['zombie', 'bat', 'skeleton', 'werewolf', 'plant', 'lab-zombie-3'] as EnemyType[]) {
      expect(resistsChipKnockback(t), t).toBe(false);
    }
  });
  it('「本当のボス」(usesBossCrit)は1体残らず対象に入る', () => {
    const ALL: EnemyType[] = ['pumpkin', 'giantbat', 'reaper', 'lab-zombie-3', 'mimir', 'jormungand',
      'skadi', 'thor', 'miguel', 'jibril', 'rafi', 'uri', 'suriel', 'acrasiel', 'idol', 'hunter',
      'bounty-ranged', 'bounty-melee', 'bounty-balance'];
    for (const t of ALL) {
      if (usesBossCrit(t)) expect(resistsChipKnockback(t), t).toBe(true);
    }
  });
});

describe('★守護霊が狙う敵は敵からも狙う(社長指示2026-08-23・v0.25.3862)', () => {
  // ボスは `bossHate` のヘイトで **技の狙い** を守護霊へ向けていたが、**移動のターゲット**は
  // 距離だけで決めていた=「撃つのは守護霊、歩いて行くのはプレイヤー」。技と移動で主語を揃える。
  const boss = (over: Partial<Enemy> = {}): Enemy => ({
    ...spawnEnemyAt('giantbat', 0, 0, 0),
    id: 'boss-1', x: 0, y: 0, width: 60, height: 60, ...over,
  } as Enemy);
  const ghostAt = (x: number, y: number, bossId?: string) =>
    ([{ kind: 'ghost-ally' as const, x, y, width: 32, height: 48, ghostBossId: bossId }]);
  const player = { x: 100, y: 0, width: 32, height: 48 } as Player;

  it('hateTarget が ghost なら、遠くても守護霊を追う', () => {
    const t = resolveEnemyTarget(boss({ hateTarget: 'ghost' }), player, ghostAt(3000, 0, 'boss-1'), 200, false, 0);
    expect(t.isSummon).toBe(true);
    expect(t.x).toBe(3000 + 16);
  });

  it('hateTarget が player なら従来どおり(距離規則)=1bit不変', () => {
    const t = resolveEnemyTarget(boss({ hateTarget: 'player' }), player, ghostAt(3000, 0, 'boss-1'), 200, false, 0);
    expect(t.isSummon).toBe(false);
    expect(t.x).toBe(100 + 16);
  });

  it('hateTarget 未設定でも従来どおり(既存セーブ/旧経路が壊れない)', () => {
    const t = resolveEnemyTarget(boss(), player, ghostAt(3000, 0, 'boss-1'), 200, false, 0);
    expect(t.isSummon).toBe(false);
  });

  it('★別のボスに紐付いた守護霊は追わない(自分の霊だけ)', () => {
    const t = resolveEnemyTarget(boss({ hateTarget: 'ghost' }), player, ghostAt(3000, 0, 'other-boss'), 200, false, 0);
    expect(t.isSummon).toBe(false);
  });

  it('★雑魚には効かない(雑魚は従来どおり ghostHateUntil のラッチだけ)', () => {
    const mob = { ...spawnEnemyAt('zombie', 0, 0, 0), id: 'z1', x: 0, y: 0, hateTarget: 'ghost' } as Enemy;
    const t = resolveEnemyTarget(mob, player, ghostAt(3000, 0, undefined), 200, false, 0);
    expect(t.isSummon).toBe(false);
  });
});

// PACING_PUZZLE.md §17-12-d/e(ウェルカム台本のサークル化): spawnEnemyAtWithTierの`tier`を
// ForcedColorTier(EnemyColorTier | 'none')へ広げた。既存呼び手(EnemyColorTierの実値のみ)の
// 挙動は不変(下の1件目)で、'none'は抽選を経ず色なし固定になる(§17-8 受け入れ条件10)。
describe('★ハンターは色ティア(青/紫/赤)の抽選を通らない(v0.25.5067・社長報告「ハンターがずっと紫のまま」)', () => {
  it('深いエリアで何体出しても colorTier が付かない(同じ場所のゾンビには付く=抽選は生きている)', () => {
    let hunterTiers = 0, zombieTiers = 0;
    for (let i = 0; i < 300; i++) {
      if (spawnEnemyAt('hunter', 6000, 0, 600_000).colorTier !== undefined) hunterTiers++;
      if (spawnEnemyAt('zombie', 6000, 0, 600_000).colorTier !== undefined) zombieTiers++;
    }
    expect(hunterTiers).toBe(0);
    expect(zombieTiers).toBeGreaterThan(0);
  });
  it('エリアによる強さのスケールは従来どおり(色だけ外す=HPは近くより深い所の方が高い)', () => {
    const near = spawnEnemyAt('hunter', 100, 0, 0).maxHealth;
    const far = spawnEnemyAt('hunter', 6000, 0, 0).maxHealth;
    expect(far).toBeGreaterThanOrEqual(near);
  });
});

describe('spawnEnemyAtWithTier (§17-12・forcedColorTierをForcedColorTierへ拡張)', () => {
  it('既存の呼び手どおりEnemyColorTierの実値を渡すと、抽選を経ずそのまま固定される(挙動不変)', () => {
    const e = spawnEnemyAtWithTier('bat', 0, 0, 0, 'purple');
    expect(e.colorTier).toBe('purple');
  });
  it("tier:'none' は抽選を経ず色ティアなしで固定される(受け入れ条件10)", () => {
    const e = spawnEnemyAtWithTier('bat', 0, 0, 0, 'none');
    expect(e.colorTier).toBeUndefined();
  });
  it("tier:'red' は抽選を経ず赤で固定される", () => {
    const e = spawnEnemyAtWithTier('bat', 0, 0, 0, 'red');
    expect(e.colorTier).toBe('red');
  });
});

// research/PC_SUPPORT.md 段2「左右の湧く距離」: スマホは均等のまま(1つも変えない)・PC は近い辺から多く。
import { spawnSideFromRoll as sideFromRoll } from './enemyUtils';
describe('湧く辺(spawnSideFromRoll)', () => {
  it('縦持ち(スマホ)は上15%・右/下/左 各約28.3%(案④・2026-10-18。並びは上→右→下→左)', () => {
    for (const [w, h] of [[405, 878], [405, 720], [540, 720]]) {
      const n = [0, 0, 0, 0];
      for (let i = 0; i < 10000; i++) n[sideFromRoll(i / 10000, w, h)]++;
      expect(n[0] / 10000).toBeCloseTo(0.15, 3);
      for (const k of [1, 2, 3]) expect(n[k] / 10000).toBeCloseTo(0.85 / 3, 2);
      // 並び(乱数が小さい順に 上→右→下→左)
      expect(sideFromRoll(0, w, h)).toBe(0);
      expect(sideFromRoll(0.16, w, h)).toBe(1);
      expect(sideFromRoll(0.5, w, h)).toBe(2);
      expect(sideFromRoll(0.99, w, h)).toBe(3);
    }
  });
  it('横長(PC 1280×720)は辺までの距離に反比例(上下が多く・左右が少ない)', () => {
    const n = [0, 0, 0, 0];
    for (let i = 0; i < 10000; i++) n[sideFromRoll(i / 10000, 1280, 720)]++;
    const top = n[0] / 10000, right = n[1] / 10000;
    expect(n[0]).toBe(n[2]);
    expect(Math.abs(n[1] - n[3])).toBeLessThanOrEqual(1);
    // 距離 500 と 780 の反比例: 上下 ≈ 0.305 / 左右 ≈ 0.195
    expect(top).toBeCloseTo(0.305, 2);
    expect(right).toBeCloseTo(0.195, 2);
    // 「歩いて来る途中の数」=割合 × 道のり が上下と左右で揃う
    expect(top * 500).toBeCloseTo(right * 780, 0);
  });
  it('乱数1.0や負でも範囲内', () => {
    expect(sideFromRoll(1, 1280, 720)).toBe(3);
    expect(sideFromRoll(-0.1, 1280, 720)).toBe(0);
    expect(sideFromRoll(1, 405, 878)).toBe(3);
  });
});

// 社長指示2026-11-04「深層域はHP・攻撃力が4倍」。
describe('深層域の HP・攻撃力(DEEP_ZONE_STRENGTH_MULT)', () => {
  it('深層域で湧いた個体の攻撃力は軍備配置の同型の4倍・体力は区域の表で4.5倍(色なしで比べる・社長指示2026-12-06)', () => {
    const shallow = spawnEnemyAtWithTier('zombie', 0, 0, 0, 'none');
    const deep = spawnEnemyAtWithTier('zombie', DEEP_X, 0, 0, 'none');
    expect(DEEP_ZONE_STRENGTH_MULT).toBe(4);
    expect(deep.maxHealth).toBeCloseTo(shallow.maxHealth * 4.5, 0);
    expect(deep.damage).toBeCloseTo(shallow.damage * 4, 3);
  });
  it('浅い場所で10分を過ぎても攻撃力は4倍にならない(時間で迫るのは従来の表の 2.1 まで)・体力は区域の表で+1.0(=2.0倍)', () => {
    const late = spawnEnemyAtWithTier('zombie', 0, 0, 20 * 60 * 1000, 'none');
    const shallow = spawnEnemyAtWithTier('zombie', 0, 0, 0, 'none');
    expect(late.maxHealth).toBeCloseTo(shallow.maxHealth * 2.0, 0);
    expect(late.damage).toBeCloseTo(shallow.damage * 2.1, 0);
    expect(areaStrengthBase(3, 4)).toBeCloseTo(2.1, 5);
    expect(areaStrengthBase(4, 4)).toBe(4);
  });
  it('固定強度タイプ(ジャイアントバット)は深層域でも強くならない', () => {
    const shallow = spawnEnemyAtWithTier('giantbat', 0, 0, 0, 'none');
    const deep = spawnEnemyAtWithTier('giantbat', DEEP_X, 0, 0, 'none');
    expect(deep.maxHealth).toBeCloseTo(shallow.maxHealth, 0);
  });
});
