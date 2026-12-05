// 武器の熟練度スキル(research/WEAPON_SKILLS.md 第2版 §5 受け入れ条件)。
// 純関数(台帳・解放・倍率)と、store 側の口(弾倉の上限・疑似プレイヤー・抜き撃ち・見切り)を固定する。
import { describe, it, expect, beforeEach } from 'vitest';
import { useGameStore, counterReplyDamage, weaponSkillRefundRound, applyWeaponSkillReadShot } from '../store/gameStore';
import {
  CATALOG_GUN_KEYS, createWeapon, effectiveMagSize, effectiveReloadMs, effectiveFireCooldown, gunShotBaseDamage,
  gunShotCritChance, gunEffectiveRangePx,
} from './weaponUtils';
import { MASTERY_MAXED_GUNS } from '../data/mastery';
import {
  WEAPON_SKILLS, WEAPON_SKILL_TABLE, WS_FOCUS_NATIVE_GUNS, WS_FOCUS_SPREAD_MULT, type WeaponSkillKey,
} from '../data/weaponSkills';
import {
  unlockedWeaponSkills, weaponSkillsForRun, weaponSkillsAllUnlocked, weaponSkillOf, ownsWeaponSkill, wsSpreadMult,
  wsPointBlankMult, wsPierceMult, wsHitDamageMult, wsPostureChipPct, wsWeakHit, refundOneRound, wsBurnMs, wsSlowMs,
  wsRicochetMaxChain, wsReadShotReady, wsBreedingMult, rescaleSummonHp, wsQuickDrawRounds, wsAmmoRecoverChance,
  wsBlastRadiusMult, wsCritBonus, wsShotOnce, isEnemySlowedForSkill, isEnemyBurningForSkill, weaponSkillLabelsForLevel,
  weaponSkillLabelsForRun, weaponSkillsUnlockedBetween, WS_SHOT_ONCE_CAP,
} from './weaponSkills';
import { buildPseudoPlayer, snapshotPlayerBuild } from './playerBuild';
import type { Player } from '../types/game';

const freshPlayer = (): Player => {
  useGameStore.getState().resetGame('warrior');
  return useGameStore.getState().player;
};
/** 銃を持たせ、スキル表を差し込んだ本人。 */
const withGuns = (keys: string[], skills: Partial<Record<string, WeaponSkillKey[]>>): Player => {
  const base = freshPlayer();
  const guns = keys.map(k => createWeapon(k));
  const melee = base.weapons.filter(w => w.isMelee);
  return { ...base, weapons: [...guns, ...melee], activeWeaponId: guns[0]?.id ?? base.activeWeaponId, weaponSkills: skills };
};
const setPlayer = (p: Player): void => useGameStore.setState({ player: p });

describe('台帳(§1・§2)', () => {
  it('表に載る銃の集合 = CATALOG_GUN_KEYS − MASTERY_MAXED_GUNS(PHILLガンには付けない)', () => {
    const want = CATALOG_GUN_KEYS.filter(k => !MASTERY_MAXED_GUNS.includes(k)).sort();
    expect(Object.keys(WEAPON_SKILL_TABLE).sort()).toEqual(want);
    expect(WEAPON_SKILL_TABLE['phill-revolver']).toBeUndefined();
  });
  it('表のスキルのキーは全部実在する・各銃は2つ', () => {
    for (const [k, row] of Object.entries(WEAPON_SKILL_TABLE)) {
      expect(row.length, k).toBe(2);
      for (const s of row) expect(WEAPON_SKILLS[s], `${k}:${s}`).toBeDefined();
    }
  });
  it('弾倉1発・弾を持たない・無限弾の銃に弾倉系(大容量弾倉・弾薬回収・会心の返し・見切り・抜き撃ち)を割り当てていない', () => {
    const magSkills: WeaponSkillKey[] = ['big-mag', 'ammo-recover-20', 'ammo-recover-50', 'crit-refund', 'read-shot', 'quick-draw'];
    for (const [k, row] of Object.entries(WEAPON_SKILL_TABLE)) {
      const w = createWeapon(k);
      const bad = w.noAmmo || w.infiniteAmmo || (w.magSize ?? 0) <= 1;
      if (!bad) continue;
      for (const s of row) expect(magSkills.includes(s), `${k} に ${s}`).toBe(false);
    }
  });
  it('名前と説明は空でない', () => {
    for (const d of Object.values(WEAPON_SKILLS)) { expect(d.name.length).toBeGreaterThan(0); expect(d.desc.length).toBeGreaterThan(0); }
  });
});

describe('解放の段階(§5-1・§5-2)', () => {
  it('熟練度2以下は何も無い・3で1段目・6で2段目', () => {
    expect(unlockedWeaponSkills('handgun-t1', 1)).toEqual([]);
    expect(unlockedWeaponSkills('handgun-t1', 2)).toEqual([]);
    expect(unlockedWeaponSkills('handgun-t1', 3)).toEqual(['power-up']);
    expect(unlockedWeaponSkills('handgun-t1', 5)).toEqual(['power-up']);
    expect(unlockedWeaponSkills('handgun-t1', 6)).toEqual(['power-up', 'quick-draw']);
    expect(unlockedWeaponSkills('handgun-t1', 10)).toEqual(['power-up', 'quick-draw']);
    expect(unlockedWeaponSkills('phill-revolver', 10)).toEqual([]);
  });
  it('weaponSkillsForRun: 解放の無い銃は載せない', () => {
    expect(weaponSkillsForRun({})).toEqual({});
    expect(weaponSkillsForRun({ 'handgun-t1': 2, 'rifle-t1': 3, 'shotgun-t1': 7 })).toEqual({
      'rifle-t1': ['pierce-chain'], 'shotgun-t1': ['reload-kick', 'point-blank'],
    });
  });
  it('?wskill=all の表は台帳どおり2段とも', () => {
    expect(weaponSkillsAllUnlocked(['handgun-t1', 'phill-revolver', undefined])).toEqual({ 'handgun-t1': ['power-up', 'quick-draw'] });
  });
  it('練習などの出撃(熟練度を無視)の焼き値は空=どのスキルも効かない', () => {
    // 通常の出撃(テスト環境は保存が空=全部Lv1)も空。
    const p = freshPlayer();
    expect(p.weaponSkills).toEqual({});
  });
  it('リザルト: 3・6 をまたいだ分の名前', () => {
    expect(weaponSkillsUnlockedBetween('handgun-t1', 2, 3)).toEqual(['威力アップ']);
    expect(weaponSkillsUnlockedBetween('handgun-t1', 2, 7)).toEqual(['威力アップ', '抜き撃ち']);
    expect(weaponSkillsUnlockedBetween('handgun-t1', 3, 5)).toEqual([]);
    expect(weaponSkillsUnlockedBetween('phill-revolver', 1, 10)).toEqual([]);
  });
  it('見せ方: 未解放は解放の熟練度つき', () => {
    const l = weaponSkillLabelsForLevel('handgun-t1', 4);
    expect(l.map(x => [x.name, x.unlocked, x.unlockLevel])).toEqual([['威力アップ', true, 3], ['抜き撃ち', false, 6]]);
    expect(weaponSkillLabelsForRun('handgun-t1', { weaponSkills: { 'handgun-t1': ['quick-draw'] } }).map(x => x.unlocked)).toEqual([false, true]);
  });
  it('見せ方: 効き方(銃の攻撃にだけ/持っているだけ)を台帳どおりに渡す', () => {
    expect(weaponSkillLabelsForLevel('handgun-t1', 6).map(x => x.kind)).toEqual(['gun', 'held']);
    for (const k of Object.keys(WEAPON_SKILL_TABLE)) {
      for (const l of weaponSkillLabelsForLevel(k, 6)) expect(l.kind).toBe(WEAPON_SKILLS[l.key].kind);
    }
  });
});

describe('銃の性能はその銃の攻撃にだけ・持っているだけの効果は所持の間だけ(§5-3)', () => {
  beforeEach(() => { freshPlayer(); });
  it('速射・大容量弾倉・早業装填・射程延長・威力アップ・会心率アップはその銃だけ', () => {
    const none = withGuns(['handgun-t2', 'shotgun-t1-cycle', 'rifle-t1'], {});
    const p = withGuns(['handgun-t2', 'shotgun-t1-cycle', 'rifle-t1'], {
      'handgun-t2': ['big-mag'], 'shotgun-t1-cycle': ['quick-reload', 'rapid-fire'], 'rifle-t1': ['long-range'],
    });
    const [hg, sg, rf] = p.weapons;
    expect(effectiveMagSize(hg, p)).toBe(effectiveMagSize(hg, none) + 1);
    expect(effectiveMagSize(sg, p)).toBe(effectiveMagSize(sg, none));
    expect(effectiveReloadMs(sg, p)).toBeCloseTo(Math.max(250, effectiveReloadMs(sg, none) * 0.75), 6);
    expect(effectiveReloadMs(hg, p)).toBe(effectiveReloadMs(hg, none));
    expect(effectiveFireCooldown(sg, p)).toBeCloseTo(effectiveFireCooldown(sg, none) * 0.9, 6);
    expect(effectiveFireCooldown(rf, p)).toBe(effectiveFireCooldown(rf, none));
    expect(gunEffectiveRangePx(rf, p)).toBeCloseTo(gunEffectiveRangePx(rf) * 1.2, 6);
    expect(gunEffectiveRangePx(hg, p)).toBe(gunEffectiveRangePx(hg));
    const pw = withGuns(['handgun-t1', 'rifle-t3-railgun'], { 'handgun-t1': ['power-up'], 'rifle-t3-railgun': ['crit-up'] });
    const pw0 = withGuns(['handgun-t1', 'rifle-t3-railgun'], {});
    expect(gunShotBaseDamage(pw.weapons[0], pw, 0)).toBeCloseTo(gunShotBaseDamage(pw0.weapons[0], pw0, 0) * 1.15, 6);
    expect(gunShotBaseDamage(pw.weapons[1], pw, 0)).toBe(gunShotBaseDamage(pw0.weapons[1], pw0, 0));
    expect(gunShotCritChance(pw.weapons[1], pw, 0)).toBeCloseTo(gunShotCritChance(pw0.weapons[1], pw0, 0) + 0.05, 6);
    expect(gunShotCritChance(pw.weapons[0], pw, 0)).toBe(gunShotCritChance(pw0.weapons[0], pw0, 0));
  });
  it('止め撃ち: 立ち止まって0.3秒以上の間だけ +5', () => {
    const p = { weaponSkills: { 'rifle-t2': ['still-shot'] as WeaponSkillKey[] }, heavySniperStillMs: 299 };
    expect(wsCritBonus(p, 'rifle-t2')).toBe(0);
    expect(wsCritBonus({ ...p, heavySniperStillMs: 300 }, 'rifle-t2')).toBeCloseTo(0.05, 9);
    expect(wsCritBonus({ ...p, heavySniperStillMs: 300 }, 'rifle-t1')).toBe(0);
  });
  it('持っているだけの効果: 所持していない銃のスキルは効かない・2丁で持っても1つ分', () => {
    const one = withGuns(['shotgun-t3-flamer'], { 'shotgun-t3-flamer': ['scorch'], 'glauncher-t3-signal': ['scorch'] });
    const two = withGuns(['shotgun-t3-flamer', 'glauncher-t3-signal'], { 'shotgun-t3-flamer': ['scorch'], 'glauncher-t3-signal': ['scorch'] });
    const notHeld = withGuns(['handgun-t1'], { 'shotgun-t3-flamer': ['scorch'] });
    expect(wsBurnMs(one, 1000)).toBe(2000);
    expect(wsBurnMs(two, 1000)).toBe(2000);
    expect(wsBurnMs(notHeld, 1000)).toBe(1000);
    expect(ownsWeaponSkill(notHeld, 'scorch')).toBe(false);
    const hold = withGuns(['handgun-t1-crossbow'], { 'handgun-t1-crossbow': ['hold-down'] });
    expect(wsSlowMs(hold, 2000)).toBe(4000);
    const rv = withGuns(['handgun-t1-derringer'], { 'handgun-t1-derringer': ['revenge'] });
    const rv0 = withGuns(['handgun-t1-derringer'], {});
    expect(counterReplyDamage(100, rv, 1)).toBe(Math.max(1, Math.round(counterReplyDamage(100, rv0, 1) * 1.5)) );
  });
  it('weaponSkillOf: 銃キーが違えば偽', () => {
    const p = { weaponSkills: { 'handgun-t1': ['power-up'] as WeaponSkillKey[] } };
    expect(weaponSkillOf(p, 'handgun-t1', 'power-up')).toBe(true);
    expect(weaponSkillOf(p, 'handgun-t2', 'power-up')).toBe(false);
    expect(weaponSkillOf(p, undefined, 'power-up')).toBe(false);
  });
});

describe('疑似プレイヤー(§5-3b)', () => {
  it('守護霊・幻影の疑似プレイヤーは空・収束は今の値のまま扱い', () => {
    const live = withGuns(['shotgun-t1-focus'], { 'shotgun-t1-focus': ['focus', 'crit-up'] });
    const snap = snapshotPlayerBuild(live);
    for (const pseudo of [buildPseudoPlayer(snap, live), buildPseudoPlayer(snap, live, { guardian: true }), buildPseudoPlayer(undefined, live)]) {
      expect(pseudo.weaponSkills).toEqual({});
      expect(pseudo.weaponSkillsNeutral).toBe(true);
      expect(wsSpreadMult(pseudo, 'shotgun-t1-focus')).toBe(1);
    }
  });
});

describe('収束(§5-4)', () => {
  it('収束型・コイル・誘導散弾: スキルありで今と完全に同じ(1)・無い時はそれより広い(1/0.7)', () => {
    for (const k of WS_FOCUS_NATIVE_GUNS) {
      expect(WEAPON_SKILL_TABLE[k]).toContain('focus');
      expect(wsSpreadMult({ weaponSkills: { [k]: ['focus'] } }, k)).toBe(1);
      expect(wsSpreadMult({ weaponSkills: {} }, k)).toBeCloseTo(1 / WS_FOCUS_SPREAD_MULT, 9);
      expect(wsSpreadMult({ weaponSkills: {} }, k)).toBeGreaterThan(1);
      // ボット・DPS計測(neutral)と疑似プレイヤーは今の値のまま
      expect(wsSpreadMult({ weaponSkills: {}, weaponSkillsNeutral: true }, k)).toBe(1);
      expect(wsSpreadMult({ weaponSkills: {}, pseudoActor: true }, k)).toBe(1);
    }
  });
  it('熟練度を無視する出撃(練習・ベンチ等)はスキルが空でも中立=収束の3丁は今の広がり・本番の出撃だけ未解放で広がる', () => {
    useGameStore.setState({ benchmarkRun: true }); // masteryIgnoredRun の旗の1つ(練習と同じ扱い)
    useGameStore.getState().resetGame('warrior');
    const ignored = useGameStore.getState().player;
    expect(ignored.weaponSkills).toEqual({});
    expect(ignored.weaponSkillsNeutral).toBe(true);
    for (const k of WS_FOCUS_NATIVE_GUNS) expect(wsSpreadMult(ignored, k)).toBe(1);
    useGameStore.setState({ benchmarkRun: false });
    useGameStore.getState().resetGame('warrior');
    const real = useGameStore.getState().player;
    expect(real.weaponSkillsNeutral).toBe(false);
    for (const k of WS_FOCUS_NATIVE_GUNS) expect(wsSpreadMult(real, k)).toBeCloseTo(1 / WS_FOCUS_SPREAD_MULT, 9);
  });
  it('ほかのショットガンは収束なら ×0.7・無ければ1', () => {
    expect(wsSpreadMult({ weaponSkills: { 'shotgun-t1': ['focus'] } }, 'shotgun-t1')).toBe(WS_FOCUS_SPREAD_MULT);
    expect(wsSpreadMult({ weaponSkills: {} }, 'shotgun-t1')).toBe(1);
  });
});

describe('倍率(§3)', () => {
  it('至近の一撃: 射程の1/4以内で×1.3・射程で×1.0・間は直線', () => {
    expect(wsPointBlankMult(0, 400)).toBe(1.3);
    expect(wsPointBlankMult(100, 400)).toBe(1.3);
    expect(wsPointBlankMult(400, 400)).toBe(1);
    expect(wsPointBlankMult(900, 400)).toBe(1);
    expect(wsPointBlankMult(250, 400)).toBeCloseTo(1.15, 9); // 100〜400 の真ん中
    expect(wsPointBlankMult(10, 0)).toBe(1);
  });
  it('群れ抜き: 1体ごと×1.15(覚醒と重ねても×1.15)・無ければ今の×0.8/覚醒は減衰なし', () => {
    expect(wsPierceMult(0, false, true)).toBe(1);
    expect(wsPierceMult(2, false, true)).toBeCloseTo(1.15 ** 2, 9);
    expect(wsPierceMult(2, true, true)).toBeCloseTo(1.15 ** 2, 9);
    expect(wsPierceMult(2, false, false)).toBeCloseTo(0.64, 9);
    expect(wsPierceMult(2, true, false)).toBe(1);
  });
  it('当たった時の倍率はその銃のスキルだけ', () => {
    const p = { weaponSkills: { 'rifle-t3': ['broken-hunt'], 'glauncher-t1': ['fuel-fire'], 'shotgun-t2-coil': ['shatter'], 'shotgun-t3': ['air-shot'] } as Partial<Record<string, WeaponSkillKey[]>> };
    const all = { broken: true, burning: true, slowed: true, airborne: true };
    expect(wsHitDamageMult(p, 'rifle-t3', all)).toBeCloseTo(1.3, 9);
    expect(wsHitDamageMult(p, 'glauncher-t1', all)).toBeCloseTo(1.25, 9);
    expect(wsHitDamageMult(p, 'shotgun-t2-coil', all)).toBeCloseTo(1.25, 9);
    expect(wsHitDamageMult(p, 'shotgun-t3', all)).toBeCloseTo(1.3, 9);
    expect(wsHitDamageMult(p, 'rifle-t3', {})).toBe(1);
    expect(wsHitDamageMult(p, 'rifle-t1', all)).toBe(1);
  });
  it('遅くなっている/燃えている の判定(gameTime)', () => {
    expect(isEnemySlowedForSkill({ iceSlowUntil: 100 }, 99)).toBe(true);
    expect(isEnemySlowedForSkill({ gravitySlowUntil: 100 }, 100)).toBe(false);
    expect(isEnemySlowedForSkill({ bossSlowUntil: 200 }, 100)).toBe(true);
    expect(isEnemySlowedForSkill({}, 0)).toBe(false);
    expect(isEnemyBurningForSkill({ burnUntil: 5 }, 4)).toBe(true);
    expect(isEnemyBurningForSkill({}, 4)).toBe(false);
  });
  it('崩し弾: ×1.3・散弾は1射撃に+1を1度だけ・削りが出ない当たりは変えない', () => {
    expect(wsPostureChipPct(3, true, false, true)).toBeCloseTo(3.9, 9);
    expect(wsPostureChipPct(1, true, true, true)).toBe(2);
    expect(wsPostureChipPct(1, true, true, false)).toBe(1);
    expect(wsPostureChipPct(0, true, false, true)).toBe(0);
    expect(wsPostureChipPct(3, false, false, true)).toBe(3);
    const seen = new Set<string>();
    expect(wsShotOnce(seen, 'a')).toBe(true);
    expect(wsShotOnce(seen, 'a')).toBe(false);
    for (let i = 0; i < WS_SHOT_ONCE_CAP + 10; i++) wsShotOnce(seen, `s${i}`);
    expect(seen.size).toBeLessThanOrEqual(WS_SHOT_ONCE_CAP);
  });
  it('弱点特化: 雑魚の弱点は会心の倍率1.8・ボスの弱点はダメージ×1.3・弱点でない時は変えない', () => {
    const chaff = { weak: true, posture: false, dmgMult: 1, critMult: 1.5 };
    const boss = { weak: true, posture: true, dmgMult: 1, critMult: 1 };
    const notWeak = { weak: false, posture: false, dmgMult: 1 / 1.5, critMult: 1 };
    expect(wsWeakHit(chaff, true).critMult).toBe(1.8);
    expect(wsWeakHit(boss, true).dmgMult).toBeCloseTo(1.3, 9);
    expect(wsWeakHit(notWeak, true)).toBe(notWeak);
    expect(wsWeakHit(chaff, false)).toBe(chaff);
  });
  it('爆風拡大×1.25・弾薬回収 20%/50%', () => {
    const p = { weaponSkills: { 'glauncher-t3': ['blast-up', 'ammo-recover-50'], 'handgun-t3': ['ammo-recover-20'] } as Partial<Record<string, WeaponSkillKey[]>> };
    expect(wsBlastRadiusMult(p, 'glauncher-t3')).toBe(1.25);
    expect(wsBlastRadiusMult(p, 'glauncher-t1')).toBe(1);
    expect(wsAmmoRecoverChance(p, 'glauncher-t3')).toBe(0.5);
    expect(wsAmmoRecoverChance(p, 'handgun-t3')).toBe(0.2);
    expect(wsAmmoRecoverChance(p, 'rifle-t1')).toBe(0);
  });
  it('跳弾の冴え: 2体まで(覚醒と重ねて+1段・最大3)', () => {
    expect(wsRicochetMaxChain(false, false)).toBe(1);
    expect(wsRicochetMaxChain(true, false)).toBe(2);
    expect(wsRicochetMaxChain(false, true)).toBe(2);
    expect(wsRicochetMaxChain(true, true)).toBe(3);
  });
  it('見切り: 0.3秒に1度まで', () => {
    expect(wsReadShotReady(undefined, 0)).toBe(true);
    expect(wsReadShotReady(1000, 1299)).toBe(false);
    expect(wsReadShotReady(1000, 1300)).toBe(true);
  });
  it('飼育: ドッグ×2・ほかの召喚×1.5・守護霊は対象外・体力は割合を保って上下', () => {
    const p = withGuns(['handgun-t2-scan'], { 'handgun-t2-scan': ['breeding'] });
    const p0 = withGuns(['handgun-t2-scan'], {});
    expect(wsBreedingMult(p, 'hero-dog')).toBe(2);
    expect(wsBreedingMult(p, 'sub-dog')).toBe(2);
    expect(wsBreedingMult(p, 'normal')).toBe(1.5);
    expect(wsBreedingMult(p, 'ghost-ally')).toBe(1);
    expect(wsBreedingMult(p0, 'hero-dog')).toBe(1);
    const up = rescaleSummonHp({ health: 30, maxHealth: 60 }, 2)!;
    expect(up).toEqual({ health: 60, maxHealth: 120, breedingMult: 2 });
    const down = rescaleSummonHp(up, 1)!;
    expect(down).toEqual({ health: 30, maxHealth: 60, breedingMult: 1 });
    expect(rescaleSummonHp(up, 2)).toBeNull();
  });
  it('抜き撃ち: 弾倉0・待ちが明けていれば1発', () => {
    expect(wsQuickDrawRounds(true, 0, undefined, 0)).toBe(1);
    expect(wsQuickDrawRounds(true, 1, undefined, 0)).toBe(0);
    expect(wsQuickDrawRounds(true, 0, 5000, 4999)).toBe(0);
    expect(wsQuickDrawRounds(true, 0, 5000, 5000)).toBe(1);
    expect(wsQuickDrawRounds(false, 0, undefined, 0)).toBe(0);
  });
});

describe('弾が戻る上限 = effectiveMagSize(§5-5)', () => {
  beforeEach(() => { freshPlayer(); });
  it('refundOneRound: 上限まで・無限弾/弾を持たない銃は無し', () => {
    expect(refundOneRound({ magazine: 2 }, 3)).toBe(3);
    expect(refundOneRound({ magazine: 3 }, 3)).toBeNull();
    expect(refundOneRound({ magazine: 0, noAmmo: true }, 3)).toBeNull();
    expect(refundOneRound({ magazine: 0, infiniteAmmo: true }, 3)).toBeNull();
  });
  it('store の口: 満タン(大容量弾倉込み)を超えない・予備弾は減らさない', () => {
    const p = withGuns(['handgun-t2'], { 'handgun-t2': ['big-mag'] });
    const gun = p.weapons[0];
    const cap = effectiveMagSize(gun, p);
    setPlayer({ ...p, weapons: p.weapons.map(w => (w.id === gun.id ? { ...w, magazine: cap - 1 } : w)) });
    const reserveBefore = useGameStore.getState().player.ammoHandgun;
    expect(weaponSkillRefundRound(gun.id)).toBe(true);
    expect(useGameStore.getState().player.weapons.find(w => w.id === gun.id)!.magazine).toBe(cap);
    expect(weaponSkillRefundRound(gun.id)).toBe(false);
    expect(useGameStore.getState().player.weapons.find(w => w.id === gun.id)!.magazine).toBe(cap);
    expect(useGameStore.getState().player.ammoHandgun).toBe(reserveBefore);
  });
  it('見切り: 所持していれば見切りの銃へ1発・0.3秒に1度・上限まで', () => {
    const p = withGuns(['handgun-t1', 'handgun-t1-derringer'], { 'handgun-t1-derringer': ['read-shot'] });
    const der = p.weapons[1];
    setPlayer({ ...p, weapons: p.weapons.map(w => (w.id === der.id ? { ...w, magazine: 0 } : w)) });
    useGameStore.setState({ gameTime: 1000 });
    applyWeaponSkillReadShot();
    expect(useGameStore.getState().player.weapons.find(w => w.id === der.id)!.magazine).toBe(1);
    applyWeaponSkillReadShot(); // 0.3秒以内
    expect(useGameStore.getState().player.weapons.find(w => w.id === der.id)!.magazine).toBe(1);
    useGameStore.setState({ gameTime: 1300 });
    applyWeaponSkillReadShot();
    expect(useGameStore.getState().player.weapons.find(w => w.id === der.id)!.magazine).toBe(2);
    useGameStore.setState({ gameTime: 2000 });
    applyWeaponSkillReadShot(); // デリンジャーの弾倉は2=上限
    expect(useGameStore.getState().player.weapons.find(w => w.id === der.id)!.magazine).toBe(2);
  });
  it('抜き撃ち(store): 持ち替えた時に弾倉0なら1発・待ち10秒は銃ごと', () => {
    const p = withGuns(['handgun-t2', 'handgun-t1'], { 'handgun-t1': ['quick-draw'] });
    const [a, b] = p.weapons;
    setPlayer({ ...p, activeWeaponId: a.id, weapons: p.weapons.map(w => (w.id === b.id ? { ...w, magazine: 0 } : w)) });
    useGameStore.setState({ gameTime: 0 });
    useGameStore.getState().setActiveWeapon(b.id);
    expect(useGameStore.getState().player.weapons.find(w => w.id === b.id)!.magazine).toBe(1);
    // 空にして戻し、すぐ持ち替えても待ち中は入らない
    useGameStore.setState(s => ({ player: { ...s.player, weapons: s.player.weapons.map(w => (w.id === b.id ? { ...w, magazine: 0 } : w)) } }));
    useGameStore.getState().setActiveWeapon(a.id);
    useGameStore.setState({ gameTime: 5000 });
    useGameStore.getState().setActiveWeapon(b.id);
    expect(useGameStore.getState().player.weapons.find(w => w.id === b.id)!.magazine).toBe(0);
    useGameStore.getState().setActiveWeapon(a.id);
    useGameStore.setState({ gameTime: 10000 });
    useGameStore.getState().setActiveWeapon(b.id);
    expect(useGameStore.getState().player.weapons.find(w => w.id === b.id)!.magazine).toBe(1);
  });
});
