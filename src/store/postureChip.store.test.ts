// ★体勢の削りの作り直し(research/dps-sim/POSTURE_SPEC.md)を、ストアを実際に動かして固定する。
//  - カウンター=防いだ技の重み×5%(技のキーは呼び手が渡す/無ければ state から)
//  - クリティカルアップLv3 の「会心なら何でも削る」は外した
//  - 爆発=一律1%・継続ダメージ=クリティカル中だけ1%(燃焼の口が明示して渡す)
//  - ナイフの振り=0・クリティカル中(当たる前)なら5
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useGameStore } from './gameStore';
import { spawnEnemyAt } from '../utils/enemyUtils';
import { bossPostureMax } from '../utils/bossPosture';
import type { Enemy, EnemyType } from '../types/game';

let now = 5_000_000;
const setup = () => {
  useGameStore.getState().resetGame('warrior');
  useGameStore.setState(st => ({
    m0Unlocked: { ...st.m0Unlocked, melee: true },
    player: { ...st.player, counterCooldownEnd: 0, pendingSwingAt: 0, health: 100, maxHealth: 100 },
  }));
};
const put = (type: EnemyType, over: Partial<Enemy> = {}, dx = 30): Enemy => {
  const p = useGameStore.getState().player;
  const e = spawnEnemyAt(type, 0, 0, useGameStore.getState().gameTime);
  e.x = p.x + p.width / 2 + dx - e.width / 2; e.y = p.y + p.height / 2 - e.height / 2;
  e.id = 'b'; e.health = 999999; e.maxHealth = 999999;
  Object.assign(e, over);
  useGameStore.setState({ enemies: [e] });
  return e;
};
const chipped = (): number => {
  const e = useGameStore.getState().enemies.find(x => x.id === 'b')!;
  const max = bossPostureMax(e);
  return Math.round(((max - (e.bossPosture ?? max)) / max) * 1000) / 10; // 器に対する%
};

beforeEach(() => {
  now = 5_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockReturnValue(0.99); // 会心を出さない
  setup();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('カウンター = 防いだ技の重み×5%', () => {
  it('呼び手が渡した技のキー(トールの一閃=重み5)で25%', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-issen' });
    expect(chipped()).toBe(25);
  });
  it('キーを渡さなければ今の state(トールの突き=重み3)から引く', () => {
    put('thor', { bossState: 'tsuki' });
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter');
    expect(chipped()).toBe(15);
  });
  it('同じ時刻のカウンター2回は2回とも入る(待ちで捨てない)', () => {
    put('thor');
    const g = useGameStore.getState();
    g.damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-harai' });
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-harai' });
    expect(chipped()).toBe(20);
  });
  it('識別できない時: ボスは重み1(5%)', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: null });
    expect(chipped()).toBe(5);
  });
});

describe('攻撃の削り(damageEnemy の受け皿)', () => {
  it('★クリティカルアップLv3でも、銃以外の会心は体勢を削らない', () => {
    put('thor');
    useGameStore.setState(st => ({ player: { ...st.player, skills: [...st.player.skills, 'crit-up'], skillLevels: { ...st.player.skillLevels, 'crit-up': 3 } } }));
    useGameStore.getState().damageEnemy('b', 10, false, true, false, 'other', 'player');
    expect(chipped()).toBe(0);
  });
  it('爆発=一律1%(プレイヤー起因)', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, true);
    expect(chipped()).toBe(1);
  });
  it("受け皿は 'dot' を削らない(クリティカル中でも0。燃焼の1%は燃焼の口が chip を明示して渡す=下の指摘1)", () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, false, false, false, 'dot', 'player');
    expect(chipped()).toBe(0);
    const gt = useGameStore.getState().gameTime;
    useGameStore.setState(st => ({ enemies: st.enemies.map(e => ({ ...e, bossSlowUntil: gt + 3000 })) }));
    useGameStore.getState().damageEnemy('b', 10, false, false, false, 'dot', 'player');
    expect(chipped()).toBe(0);
  });
  it('中立(英雄)・犬・護衛の軍人(channel null)の爆発は削らない', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, true, false, false, 'other', 'neutral');
    now += 1000; useGameStore.setState(st => ({ gameTime: st.gameTime + 1000 }));
    useGameStore.getState().damageEnemy('b', 10, true, false, false, 'other', 'dog');
    now += 1000; useGameStore.setState(st => ({ gameTime: st.gameTime + 1000 }));
    useGameStore.getState().damageEnemy('b', 10, true, false, false, null, 'player');
    expect(chipped()).toBe(0);
  });
});

describe('ナイフの振り: 0・クリティカル中(当たる前の敵)なら5', () => {
  it('通常は削らない', () => {
    put('thor');
    useGameStore.getState().triggerCounter();
    expect(useGameStore.getState().enemies[0].health).toBeLessThan(999999); // 当たってはいる
    expect(chipped()).toBe(0);
  });
  it('黄色の輪の間は5%', () => {
    const gt = useGameStore.getState().gameTime;
    put('thor', { bossSlowUntil: gt + 3000 });
    useGameStore.getState().triggerCounter();
    expect(chipped()).toBe(5);
  });
});

// ---------------------------------------------------------------------------------------------
// 品質監査の指摘 1〜5 の固定
// ---------------------------------------------------------------------------------------------
const critOn = () => {
  const gt = useGameStore.getState().gameTime;
  useGameStore.setState(st => ({ enemies: st.enemies.map(e => ({ ...e, bossSlowUntil: gt + 3000 })) }));
};

describe('指摘1: 継続ダメージの1%は燃焼の口だけ', () => {
  it("'dot' の目印だけの当たり(タレットの爆風・援軍・召喚・犬・味方の射撃・生存者)はクリティカル中でも0(光線の脈・ハリケーンは下の2巡目の指摘1・4)", () => {
    put('thor');
    critOn();
    const g = useGameStore.getState();
    g.damageEnemy('b', 10, true, false, false, 'dot'); // タレットの爆風の形(爆発+'dot')
    g.damageEnemy('b', 10, false, false, false, 'dot'); // 援軍・召喚・犬・味方の射撃・生存者の形
    now += 1000;
    expect(chipped()).toBe(0);
  });
  it('燃焼(tickBurningEnemies): 普段は0・クリティカル中だけ1', () => {
    const gt = useGameStore.getState().gameTime;
    put('thor', { burnUntil: gt + 10_000, burnDpsTick: 3 });
    useGameStore.getState().tickBurningEnemies();
    expect(useGameStore.getState().enemies[0].health).toBeLessThan(999999); // 燃えてはいる
    expect(chipped()).toBe(0);
    critOn();
    useGameStore.setState(st => ({ enemies: st.enemies.map(e => ({ ...e, lastBurnTickAt: undefined })) }));
    useGameStore.getState().tickBurningEnemies();
    expect(chipped()).toBe(1);
  });
  it('守護霊の炎の燃焼もプレイヤーと同じ(クリティカル中だけ1)', () => {
    const gt = useGameStore.getState().gameTime;
    put('thor', { burnUntil: gt + 10_000, burnDpsTick: 3, burnByGhost: true, bossSlowUntil: gt + 3000 });
    useGameStore.getState().tickBurningEnemies();
    expect(useGameStore.getState().enemies[0].health).toBeLessThan(999999);
    expect(chipped()).toBe(1);
  });
});

describe('指摘2: 新しい銃(衛星弾の接触)はプレイヤー本人の銃弾と同じ', () => {
  // 的は衛星弾(ショットガン)が弱点でない体勢値持ち(ミーミル=ライフルだけ)。弱点の削り(research/GUN_WEAKNESS.md §6=本編でも効く)と混ぜないため。
  const runSatellite = async (crit: boolean, target: EnemyType = 'mimir'): Promise<number> => {
    const { createWeapon } = await import('../utils/weaponUtils');
    const { SATELLITE_WEAPON_KEY, SAT_ORBIT_RADIUS_PX } = await import('../utils/satelliteOrbit');
    const { tickNewGuns, resetNewGunsTick } = await import('../utils/newGunsTick');
    resetNewGunsTick();
    const sat = createWeapon(SATELLITE_WEAPON_KEY);
    useGameStore.setState(st => ({ player: { ...st.player, weapons: [sat, ...st.player.weapons.filter(w => w.isMelee)], activeWeaponId: sat.id } }));
    const p = useGameStore.getState().player;
    // 衛星の軌道(足元を中心に半径 SAT_ORBIT_RADIUS_PX の楕円)にかかる位置へ大きい的を置く。
    const e = put(target, {}, 0);
    e.x = p.x + p.width / 2 - e.width / 2 + SAT_ORBIT_RADIUS_PX; e.y = p.y + p.height - e.height / 2;
    e.width = 80; e.height = 80;
    useGameStore.setState({ enemies: [{ ...e, ...(crit ? { bossSlowUntil: useGameStore.getState().gameTime + 1e9 } : {}) }] });
    let gt = useGameStore.getState().gameTime;
    for (let i = 0; i < 60; i++) {
      gt += 50; now += 50;
      useGameStore.setState({ gameTime: gt });
      tickNewGuns({ gameTime: gt, dtSec: 0.05, moveInput: true });
      if (useGameStore.getState().enemies[0].health < 999999) break;
    }
    expect(useGameStore.getState().enemies[0].health).toBeLessThan(999999); // 当たってはいる
    return chipped();
  };
  it('普段は0', async () => { expect(await runSatellite(false)).toBe(0); });
  it('クリティカル中は1', async () => { expect(await runSatellite(true)).toBe(1); });
  it('弱点(トール=ショットガン)なら普段でも弱点の削り1(§6 本編採用)', async () => { expect(await runSatellite(false, 'thor')).toBe(1); });
});

describe('指摘3: parryLocal の弾き(矢の雨・宇宙飛行士の投げ物・墓石)は持ち主の体勢を削る', () => {
  const parryLocalBlasts = async (moveKeys: string[], owner: EnemyType) => {
    const { applyPumpkinBlastDamage, NOOP_COMBAT_EFFECTS } = await import('../utils/combatTick');
    put(owner, {}, 400); // 持ち主は遠く(効果は返らない)
    const p = useGameStore.getState().player;
    const cx = p.x + p.width / 2, cy = p.y + p.height / 2;
    useGameStore.setState(st => ({
      player: { ...st.player, counterWindowStart: now - 10, counterWindowEnd: now + 300 },
      pumpkinBlasts: moveKeys.map(k => ({ x: cx, y: cy, radius: 30, damage: 5, enemyId: 'b', moveKey: k, parryNoDamage: true, parryLocal: true })),
    }));
    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });
  };
  it('旗手の矢の雨(M14 重み3)=15%・ダメージは返さない', async () => {
    await parryLocalBlasts(['liberty-arrow'], 'mutant-liberty');
    expect(useGameStore.getState().enemies[0].health).toBe(999999);
    expect(chipped()).toBe(15);
  });
  it('亡霊の墓石(M18 重み2)=10%', async () => {
    await parryLocalBlasts(['wraith-grave'], 'mutant-wraith');
    expect(chipped()).toBe(10);
  });
  it('★亡霊の墓石は1つごと: 同じフレームに3つ弾いたら30%(1件にまとめない)', async () => {
    await parryLocalBlasts(['wraith-grave', 'wraith-grave', 'wraith-grave'], 'mutant-wraith');
    expect(chipped()).toBe(30);
  });
  it('ほかの技は今どおり最大1件だけ(残骸×3=国旗なしでも1件ぶん)', async () => {
    const { counterMoveRowOf, COUNTER_PCT_PER_WEIGHT } = await import('../utils/postureChip');
    await parryLocalBlasts(['astro-debris', 'astro-debris', 'astro-debris'], 'mutant-astro');
    expect(chipped()).toBe(counterMoveRowOf('astro-debris')!.weight * COUNTER_PCT_PER_WEIGHT);
  });
  it('同じフレームに同じ持ち主の弾を複数弾いたら、重みの一番大きい1件だけ(国旗 M16 重み5=25%)', async () => {
    await parryLocalBlasts(['astro-debris', 'astro-flag', 'astro-missile'], 'mutant-astro');
    expect(chipped()).toBe(25);
  });
});

describe('指摘4: 1回きりの大きい削りは待ちで消されない', () => {
  it('銃1%の直後の殺陣(クリティカル中=10+5)が入る・殺陣は待ちを始めない', async () => {
    const { attackChip } = await import('../utils/postureChip');
    put('thor');
    critOn();
    const g = useGameStore.getState();
    g.damageEnemy('b', 1, false, false, false, 'gun', 'player', null, 1, null, undefined, undefined, { chip: attackChip('gun-crit') });
    expect(chipped()).toBe(1);
    useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined,
      { chip: attackChip('katana-satsujin', { meleeCrit: isCrit() }) });
    expect(chipped()).toBe(16);
    // 殺陣は待ちを始めない・待ちの最大も上げない: 待ちは銃の1%が始めた物のまま(最大1)。
    // 同じ時刻の先端の当たり(5)は、待ちの最大(1)との差の4だけ入る(2巡目の指摘5。殺陣が最大を15へ上げていたら捨てられる)。
    useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined, { chip: attackChip('whip-tip') });
    expect(chipped()).toBe(20);
  });
  it('投げ・振り回し・地割り・土竜・秘奥義の着地も同じ(待ちの中で続けて入る)', async () => {
    const { attackChip } = await import('../utils/postureChip');
    put('thor');
    for (const k of ['brawler-throw', 'whip-swing-bump', 'brawler-stomp', 'brawler-mogura', 'brawler-secret-land'] as const) {
      useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined, { chip: attackChip('gun-crit') });
      useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined, { chip: attackChip(k) });
    }
    // 銃1%は1回目だけ(以後は待ちの中)・大きい削りは全部 = 1 + 5 + 10 + 10 + 10 + 15
    expect(chipped()).toBe(51);
  });
});
const isCrit = () => {
  const e = useGameStore.getState().enemies[0];
  return (e.bossSlowUntil ?? 0) > useGameStore.getState().gameTime;
};

describe('守護霊も本人と同じ表で削る(社長「守護霊も削って」)', () => {
  it('守護霊の爆風は1(守護霊の地雷の形=channel null・hateSource ghost)', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, true, false, false, null, 'ghost');
    expect(chipped()).toBe(1);
  });
  it('守護霊のタレットの爆風は0(タレットの呼び口の形=爆発+dot+skip)', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, true, false, false, 'dot', 'player', null, 1, null, undefined, undefined, { skip: true });
    expect(chipped()).toBe(0);
  });
  it('守護霊の非爆発・非会心の当たり(channel null)は0・クリティカル中の振りは呼び口が chip を渡す', async () => {
    const { attackChip } = await import('../utils/postureChip');
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, false, true, false, null, 'ghost');
    expect(chipped()).toBe(0);
    critOn();
    useGameStore.getState().damageEnemy('b', 10, false, false, true, null, 'ghost', null, 1, null, undefined, undefined,
      { chip: attackChip('knife-swing', { meleeCrit: isCrit() }) });
    expect(chipped()).toBe(5);
  });
});

describe('協力プレイ(守護霊の同行)は体勢の最大値×1.6(社長「協力プレイの時、体勢値を1.6倍にする。」)', () => {
  const countersToBreak = (): number => {
    for (let n = 1; n <= 20; n++) {
      useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-issen' });
      const e = useGameStore.getState().enemies.find(x => x.id === 'b')!;
      if (e.bossFullStunUntil !== undefined) return n;
    }
    return -1;
  };
  it('同行していない時: 重み5(25%)のカウンター4回で崩れる', () => {
    put('thor');
    expect(countersToBreak()).toBe(4);
  });
  it('守護霊が同行している時: 25%が「最大値×1.6」に対して効く=7回(25/1.6=15.6%ずつ)', () => {
    put('thor');
    const p = useGameStore.getState().player;
    useGameStore.setState(st => ({ summons: [...st.summons, { id: 'ga', kind: 'ghost-ally', x: p.x + 200, y: p.y + 200, width: 20, height: 20, health: 100, maxHealth: 100 } as unknown as typeof st.summons[number]] }));
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-issen' });
    expect(chipped()).toBe(15.6); // 体勢の割合で 25/1.6
    expect(countersToBreak()).toBe(6); // 1回目は上で入れた=合計7回
  });
  it('途中で守護霊が抜けても今の体勢の割合は保たれる(以後の削りは元の25%)', () => {
    put('thor');
    const p = useGameStore.getState().player;
    useGameStore.setState(st => ({ summons: [...st.summons, { id: 'ga', kind: 'ghost-ally', x: p.x + 200, y: p.y + 200, width: 20, height: 20, health: 100, maxHealth: 100 } as unknown as typeof st.summons[number]] }));
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-issen' });
    expect(chipped()).toBe(15.6);
    useGameStore.setState(st => ({ summons: st.summons.filter(s => s.kind !== 'ghost-ally') }));
    expect(chipped()).toBe(15.6);
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-issen' });
    expect(chipped()).toBe(40.6);
  });
});

// ---------------------------------------------------------------------------------------------
// 品質監査2巡目の指摘 1〜6 の固定
// ---------------------------------------------------------------------------------------------
const breakCallouts = (): number => useGameStore.getState().effects.filter(f => (f as { text?: string }).text === 'BREAK!').length;
/** 体勢を残り pct% にしておく(崩れの合図を見るため)。 */
const leavePosture = (pct: number) => {
  useGameStore.setState(st => ({ enemies: st.enemies.map(e => ({ ...e, bossPosture: bossPostureMax(e) * pct / 100 })) }));
};

describe('2巡目の指摘1: 銃の光線の脈(アイレーザー・氷槍の床・火炎放射器)はクリティカル中だけ1・金環は0', () => {
  // ★光線の脈の当て口(useGameLoop の applyBeamPulse)はゲームループの中の関数でストアから直には動かせない。
  //   ここでは当て口が damageEnemy へ渡す形(銃の光線 isGunBeam=true かつ当たる前の敵がクリティカル中なら gunShotChip(null, true)・
  //   それ以外は何も渡さない)を固定する。金環(サブウェポン)の呼び口は isGunBeam=false。
  const beamPulse = async (hate: 'player' | 'ghost', isGunBeam = true) => {
    const { gunShotChip } = await import('../utils/postureChip');
    const spec = isGunBeam && isCrit() ? { chip: gunShotChip(null, true) } : undefined;
    useGameStore.getState().damageEnemy('b', 10, false, false, false, 'dot', hate, null, 1, null, undefined, undefined, spec);
  };
  it('金環(isGunBeam=false)はクリティカル中でも0(本人・守護霊とも)', async () => {
    put('thor');
    critOn();
    await beamPulse('player', false);
    expect(chipped()).toBe(0);
    now += 1000; useGameStore.setState(st => ({ gameTime: st.gameTime + 1000 }));
    critOn();
    await beamPulse('ghost', false);
    expect(chipped()).toBe(0);
  });
  it('普段は0', async () => {
    put('thor');
    await beamPulse('player');
    expect(chipped()).toBe(0);
  });
  it('クリティカル中は1(本人・守護霊とも)', async () => {
    put('thor');
    critOn();
    await beamPulse('player');
    expect(chipped()).toBe(1);
    now += 1000; useGameStore.setState(st => ({ gameTime: st.gameTime + 1000 }));
    critOn();
    await beamPulse('ghost');
    expect(chipped()).toBe(2);
  });
});

describe('2巡目の指摘2: 守護霊のパイルドライバーは5(弾の weaponKey ではなく持っている銃で見る)', () => {
  it('守護霊の銃の口 → 削りの形', async () => {
    const { gunShotPostureChip, ghostFiredGunKey, PILEDRIVER_WEAPON_KEY, SIGNAL_WEAPON_KEY } = await import('../utils/weaponUtils');
    expect(gunShotPostureChip(ghostFiredGunKey(PILEDRIVER_WEAPON_KEY), false, false).pct).toBe(5);
    expect(gunShotPostureChip(ghostFiredGunKey(PILEDRIVER_WEAPON_KEY), true, true).pct).toBe(5);
    // シグナルランチャーは代わりのグレネードガンで撃つ(=10%の行ではない)。
    expect(ghostFiredGunKey(SIGNAL_WEAPON_KEY)).toBe('glauncher-t3');
    expect(gunShotPostureChip(ghostFiredGunKey(SIGNAL_WEAPON_KEY), false, false).pct).toBe(0);
    // 'ghost-gun' のまま引くと0になっていた(直す前の形)。
    expect(gunShotPostureChip('ghost-gun', false, false).pct).toBe(0);
  });
  it('守護霊の弾(channel null・hateSource ghost)にパイルドライバーの削りを渡すと5', async () => {
    const { gunShotPostureChip, ghostFiredGunKey, PILEDRIVER_WEAPON_KEY } = await import('../utils/weaponUtils');
    put('thor');
    useGameStore.getState().damageEnemy('b', 10, false, false, false, null, 'ghost', null, 1, null, undefined, undefined,
      { chip: gunShotPostureChip(ghostFiredGunKey(PILEDRIVER_WEAPON_KEY), false, isCrit()) });
    expect(chipped()).toBe(5);
  });
});

describe('2巡目の指摘3: 弾き・受け流しで崩れた時も紫の合図と計測が出る', () => {
  it('効果を返さない弾き(矢の雨)で崩れると BREAK! と計測', async () => {
    const { applyPumpkinBlastDamage, NOOP_COMBAT_EFFECTS } = await import('../utils/combatTick');
    const { getBotTelemetry } = await import('../utils/botTelemetry');
    put('mutant-liberty', {}, 400);
    leavePosture(10);
    const broken0 = getBotTelemetry().postureBroken;
    const p = useGameStore.getState().player;
    const cx = p.x + p.width / 2, cy = p.y + p.height / 2;
    useGameStore.setState(st => ({
      player: { ...st.player, counterWindowStart: now - 10, counterWindowEnd: now + 300 },
      pumpkinBlasts: [{ x: cx, y: cy, radius: 30, damage: 5, enemyId: 'b', moveKey: 'liberty-arrow', parryNoDamage: true, parryLocal: true }],
    }));
    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });
    expect(useGameStore.getState().enemies[0].bossFullStunUntil).toBeGreaterThan(useGameStore.getState().gameTime);
    expect(breakCallouts()).toBe(1);
    expect(getBotTelemetry().postureBroken).toBe(broken0 + 1);
  });
  it('体当たりの受け流しで崩れると BREAK! と計測', async () => {
    const { applyContactDamage, NOOP_COMBAT_EFFECTS } = await import('../utils/combatTick');
    const { getBotTelemetry } = await import('../utils/botTelemetry');
    const e = put('miguel', {}, 0);
    const gt = useGameStore.getState().gameTime;
    useGameStore.setState(st => ({
      enemies: [{ ...e, bossState: 'mdash-move', bossStateUntil: gt + 1000 }], // ミゲルの踏み込み(体をぶつけに行く技=受け流しの対象)
      player: {
        ...st.player,
        x: e.x + e.width / 2 - st.player.width / 2, y: e.y + e.height / 2 - st.player.height / 2,
        health: 9999, maxHealth: 9999, invulnerable: false, invulnerableTime: 0, counterWindowEnd: now + 5000,
      },
    }));
    leavePosture(5);
    const broken0 = getBotTelemetry().postureBroken;
    applyContactDamage(gt, false, 0, NOOP_COMBAT_EFFECTS);
    const boss = useGameStore.getState().enemies[0];
    expect(boss.rootUntil).toBeGreaterThan(gt); // 受け流しが成立した
    expect(boss.bossFullStunUntil).toBeGreaterThan(gt);
    expect(breakCallouts()).toBe(1);
    expect(getBotTelemetry().postureBroken).toBe(broken0 + 1);
  });
});

describe('2巡目の指摘4: 鞭のハリケーンはクリティカル中だけ5', () => {
  const tickOnce = () => {
    const e = useGameStore.getState().enemies[0];
    useGameStore.setState({ hurricane: { rootX: e.x + e.width / 2, rootY: e.y + e.height / 2, endsAt: now + 5000, radius: 400, level: 1, lastTickAt: 0, lastDamageAt: 0 } });
    useGameStore.getState().tickHurricane();
    expect(useGameStore.getState().enemies[0].health).toBeLessThan(999999); // 巻き込んではいる
  };
  it('普段は0', () => {
    put('thor');
    tickOnce();
    expect(chipped()).toBe(0);
  });
  it('クリティカル中(当たる前の敵)は5', () => {
    put('thor');
    critOn();
    tickOnce();
    expect(chipped()).toBe(5);
  });
});

describe('2巡目の指摘5: 待ちの中の大きい削りは差分だけ入る(小さい削りが後の大きい削りを消さない)', () => {
  it('燃焼1%の直後の燕返し5%が、合わせて5%になる', async () => {
    const { attackChip } = await import('../utils/postureChip');
    const gt = useGameStore.getState().gameTime;
    put('thor', { burnUntil: gt + 10_000, burnDpsTick: 3, bossSlowUntil: gt + 3000 });
    useGameStore.getState().tickBurningEnemies();
    expect(chipped()).toBe(1);
    useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined, { chip: attackChip('katana-tsubame') });
    expect(chipped()).toBe(5);
  });
  it('銃1% → 0.1秒後に燕返し5%(差の4) → 0.2秒後に一閃3%は捨てる・待ちの起点は変えない', async () => {
    const { attackChip } = await import('../utils/postureChip');
    put('thor');
    const step = (ms: number) => { now += ms; useGameStore.setState(st => ({ gameTime: st.gameTime + ms })); };
    const hit = (k: 'gun-crit' | 'katana-tsubame' | 'katana-issen') =>
      useGameStore.getState().damageEnemy('b', 1, false, false, false, 'other', 'player', null, 1, null, undefined, undefined, { chip: attackChip(k) });
    const gt0 = useGameStore.getState().gameTime;
    hit('gun-crit');
    expect(chipped()).toBe(1);
    step(100); hit('katana-tsubame');
    expect(chipped()).toBe(5);
    expect(useGameStore.getState().enemies[0].bossPostureChipCdAt).toBe(gt0); // 起点は銃の時刻のまま
    step(100); hit('katana-issen');
    expect(chipped()).toBe(5); // 同じ待ちの中の3%は捨てられる
    step(150); hit('katana-issen'); // 0.35秒後=待ちの外=新しい待ち
    expect(chipped()).toBe(8);
  });
  it('カウンターの仲間は今どおり待ちを見ない', () => {
    put('thor');
    useGameStore.getState().damageEnemy('b', 1, true); // 爆発1%(待ちを始める)
    useGameStore.getState().damageEnemy('b', 0, false, true, false, 'other', 'player', 'counter', 1, null, undefined, undefined, { moveKey: 'thor-harai' });
    expect(chipped()).toBe(11);
  });
});

describe('2巡目の指摘6: 同じフレームの普通の弾きと効果を返さない弾きは、持ち主ごとに重みの一番大きい1件だけ', () => {
  const mixedParry = async (regular: string, local: string) => {
    const { applyPumpkinBlastDamage, NOOP_COMBAT_EFFECTS } = await import('../utils/combatTick');
    put('mutant-astro', {}, 400);
    const p = useGameStore.getState().player;
    const cx = p.x + p.width / 2, cy = p.y + p.height / 2;
    useGameStore.setState(st => ({
      player: { ...st.player, counterWindowStart: now - 10, counterWindowEnd: now + 300 },
      pumpkinBlasts: [
        { x: cx, y: cy, radius: 30, damage: 5, enemyId: 'b', moveKey: regular, parryNoDamage: true },
        { x: cx, y: cy, radius: 30, damage: 5, enemyId: 'b', moveKey: local, parryNoDamage: true, parryLocal: true },
      ],
    }));
    applyPumpkinBlastDamage(NOOP_COMBAT_EFFECTS, { thorOrbitDist: 300, thorCounterLeapMs: 500 });
  };
  it('効果を返さない弾きの方が重い(国旗 M16 重み5 vs 残骸 M17 重み1)=25%だけ', async () => {
    await mixedParry('astro-debris', 'astro-flag');
    expect(chipped()).toBe(25);
  });
  it('普通の弾きの方が重い(国旗 vs 残骸)=25%だけ', async () => {
    await mixedParry('astro-flag', 'astro-debris');
    expect(chipped()).toBe(25);
  });
});
