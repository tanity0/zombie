// 社長指示2026-11-29「パニッシャーも切り離し」「小烏丸、仕様変える」の配線テスト。
//  1. パニッシャーの巻き込みのダメージの土台は、今使っている近接の型の土台(格闘/刀・小烏丸/鞭)。ナイフは今のまま。
//  2. 小烏丸: 一閃のクールダウンは刀と同じく有り・オート斬撃の射程は刀Lv3の MURASAME_RANGE_MULT 倍・カウンターのクールダウン無しは残す。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  useGameStore, PUNISHER_TWO_BEAT_MS, punisherBaseDamage, brawlerSwingBaseDamage, whipBaseDamage, strikerMeleeMult,
  KATANA_DAMAGE_BY_LEVEL, KATANA_RANGE_BY_LEVEL, MURASAME_RANGE_MULT, katanaRange, katanaReach, huntingReachBonus,
  KATANA_DASH_MS, KATANA_DASH_COOLDOWN_MS, isCounterActive, counterAcceptMsOf,
} from './gameStore';
import { masteryMultOf } from '../utils/mastery';
import { spawnEnemyAtWithTier } from '../utils/enemyUtils';
import { snapshotPlayerBuild } from '../utils/playerBuild';
import { resolveGhostBuild, clearGhostBuildCache } from '../utils/ghostBuild';
import { FIXED_GUARDIANS } from '../data/fixedGuardians';
import type { Enemy, Player, SubWeaponKey } from '../types/game';

let now = 3_000_000;
const st = () => useGameStore.getState();
const byId = (id: string) => st().enemies.find(e => e.id === id)!;
const fresh = (cls = 'warrior'): Player => { st().resetGame(cls); return st().player; };
const withSubs = (p: Player, subs: SubWeaponKey[], lv: Partial<Record<SubWeaponKey, number>> = {}): Player => ({
  ...p, subWeapons: subs, subWeaponLevels: { ...Object.fromEntries(subs.map(k => [k, 1])), ...lv },
});

beforeEach(() => { now = 3_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); clearGhostBuildCache(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('パニッシャーの土台は使っている型の土台(切り離し)', () => {
  it('ナイフ(どの型でもない)は今のまま=近接武器の damage × strikerMeleeMult', () => {
    const p = withSubs(fresh(), []);
    const melee = p.weapons.find(w => w.isMelee);
    expect(punisherBaseDamage(p)).toBe((melee?.damage ?? 6) * strikerMeleeMult(p));
  });
  it('格闘=brawlerSwingBaseDamage(盗賊の×1.5・装備倍率込み)。近接武器の damage を見ない', () => {
    for (const lv of [1, 2, 3]) {
      const p = withSubs(fresh('rogue'), ['brawler'], { brawler: lv });
      expect(punisherBaseDamage(p)).toBe(brawlerSwingBaseDamage(p));
      const heavyKnife = { ...p, weapons: p.weapons.map(w => (w.isMelee ? { ...w, damage: 999 } : w)) };
      expect(punisherBaseDamage(heavyKnife)).toBe(punisherBaseDamage(p));
    }
    const rogue = withSubs(fresh('rogue'), ['brawler'], { brawler: 3 });
    expect(punisherBaseDamage(rogue)).toBeCloseTo(38 * 1.5 * (rogue.equipBonus?.damageMult ?? 1), 6);
  });
  it('鞭=whipBaseDamage × strikerMeleeMult', () => {
    for (const lv of [1, 2, 3]) {
      const p = withSubs(fresh(), ['whip'], { whip: lv });
      expect(punisherBaseDamage(p)).toBe(whipBaseDamage(p) * strikerMeleeMult(p));
    }
  });
  it('刀・小烏丸=KATANA_DAMAGE_BY_LEVEL × strikerMeleeMult(小烏丸は刀Lv3)', () => {
    for (const lv of [1, 2, 3]) {
      const p = withSubs(fresh(), ['katana'], { katana: lv });
      expect(punisherBaseDamage(p)).toBe(KATANA_DAMAGE_BY_LEVEL[lv] * strikerMeleeMult(p));
    }
    const m = { ...fresh(), subWeapons: ['murasame'] as SubWeaponKey[], subWeaponLevels: {} };
    expect(punisherBaseDamage(m)).toBe(KATANA_DAMAGE_BY_LEVEL[3] * strikerMeleeMult(m));
  });
  // 敵側の被ダメ倍率(damageEnemy の中)は型によらず同じなので、ナイフと格闘Lv3の受けたダメージの比で配線を確かめる。
  const punisherDrop = (subs: SubWeaponKey[], lv: Partial<Record<SubWeaponKey, number>>) => {
    now = 3_000_000;
    fresh();
    useGameStore.setState(s => ({ player: { ...s.player, subWeapons: subs, subWeaponLevels: lv, skills: ['punisher'], skillLevels: { punisher: 1 } } }));
    const p = st().player;
    const px = p.x + 400, py = p.y;
    const flyer: Enemy = { ...spawnEnemyAtWithTier('zombie', px, py, st().gameTime, 'none'), id: 'fly', health: 999, maxHealth: 999,
      knockbackUntil: now + 200, knockbackVx: 300, knockbackVy: 0 };
    const victim: Enemy = { ...spawnEnemyAtWithTier('zombie', px + 10, py, st().gameTime, 'none'), id: 'vic', health: 99999, maxHealth: 99999 };
    useGameStore.setState({ enemies: [flyer, victim] });
    st().updateEnemies(1 / 60);
    expect(byId('vic').punisherPendingAt).toBe(now + PUNISHER_TWO_BEAT_MS);
    now += PUNISHER_TWO_BEAT_MS + 1; st().updateEnemies(1 / 60);
    const pl = st().player;
    return { drop: 99999 - byId('vic').health, dmg: Math.max(1, Math.round(punisherBaseDamage(pl) * 0.5 * masteryMultOf(pl, 'loadout'))) };
  };
  it('配線: 巻き込まれた敵へのダメージが土台の式で変わる(格闘Lv3 とナイフの比=式の比)', () => {
    const knife = punisherDrop([], {});
    const br = punisherDrop(['brawler'], { brawler: 3 });
    expect(knife.drop).toBeGreaterThan(0);
    expect(br.dmg).not.toBe(knife.dmg);
    expect(br.drop / knife.drop).toBeCloseTo(br.dmg / knife.dmg, 6);
  });
});

describe('小烏丸: 射程は刀Lv3の1.2倍', () => {
  it('katanaRange / katanaReach が小烏丸の時だけ伸びる(刀は今のまま)', () => {
    expect(MURASAME_RANGE_MULT).toBe(1.2);
    const k = withSubs(fresh(), ['katana'], { katana: 3 });
    expect(katanaRange(k)).toBe(KATANA_RANGE_BY_LEVEL[3]);
    const m = { ...fresh(), subWeapons: ['murasame'] as SubWeaponKey[], subWeaponLevels: {} };
    expect(katanaRange(m)).toBeCloseTo(KATANA_RANGE_BY_LEVEL[3] * 1.2, 6);
    expect(katanaReach(m)).toBeCloseTo(KATANA_RANGE_BY_LEVEL[3] * 1.2 + huntingReachBonus(m), 6);
    expect(katanaReach({ ...m, subWeapons: ['murasame', 'striker-hunting'], subWeaponLevels: { 'striker-hunting': 3 }, huntingCharged: true }))
      .toBeGreaterThan(katanaRange(m)); // ハンティングの伸びは上に足される
  });
  it('守護霊・固定の守護霊(小烏丸使い)も同じ射程', () => {
    const run = { ...fresh(), subWeapons: ['murasame'] as SubWeaponKey[], subWeaponLevels: {} };
    const ghost = resolveGhostBuild(snapshotPlayerBuild(run), fresh()).player;
    expect(katanaRange(ghost)).toBeCloseTo(KATANA_RANGE_BY_LEVEL[3] * MURASAME_RANGE_MULT, 6);
    const g = FIXED_GUARDIANS.find(x => x.profile.snapshot?.subWeapons?.includes('murasame'));
    expect(g).toBeDefined();
    const fixed = resolveGhostBuild(g!.profile.snapshot ?? undefined, fresh(), { guardian: true }).player;
    expect(katanaRange(fixed)).toBeCloseTo(KATANA_RANGE_BY_LEVEL[3] * MURASAME_RANGE_MULT, 6);
  });
});

describe('小烏丸: 一閃もカウンターもクールダウンは刀と同じ', () => {
  const setupDash = (subs: SubWeaponKey[]) => {
    fresh();
    useGameStore.setState(s => ({
      isPaused: false, enemies: [],
      player: { ...s.player, subWeapons: subs, subWeaponLevels: subs.includes('katana') ? { katana: 3 } : {}, counterCooldownEnd: 0,
        katanaDashCooldownEnd: 0, katanaRecoveryUntil: 0, katanaDashUntil: 0 },
    }));
  };
  it('小烏丸: 一閃のクールダウン終わり=刀と同じ。硬直が明けてもクールダウン中は出ない', () => {
    setupDash(['murasame']);
    const t0 = now;
    expect(st().triggerKatanaDash(1, 0)).toBe(true);
    expect(st().player.katanaDashCooldownEnd).toBe(t0 + KATANA_DASH_MS + KATANA_DASH_COOLDOWN_MS);
    now = st().player.katanaRecoveryUntil + 1;
    expect(now).toBeLessThan(st().player.katanaDashCooldownEnd);
    expect(st().triggerKatanaDash(1, 0)).toBe(false);
    now = st().player.katanaDashCooldownEnd + 1;
    expect(st().triggerKatanaDash(1, 0)).toBe(true);
  });
  it('小烏丸: 一閃でもカウンターの窓が既存の時間だけ開く(刀は開かない・社長指示2026-11-29)', () => {
    setupDash(['murasame']);
    st().triggerKatanaDash(1, 0);
    expect(isCounterActive(st().player, now)).toBe(true);
    expect(st().player.counterWindowEnd - now).toBe(counterAcceptMsOf(st().player));
    setupDash(['katana']);
    st().triggerKatanaDash(1, 0);
    expect(isCounterActive(st().player, now)).toBe(false);
  });
  it('小烏丸: 一閃でカウンターのクールダウンも延びる(刀と同じ・社長指示2026-11-29「カウンターも、CD有り」)', () => {
    setupDash(['murasame']);
    st().triggerKatanaDash(1, 0);
    expect(st().player.counterCooldownEnd).toBe(st().player.katanaDashCooldownEnd);
    setupDash(['katana']);
    st().triggerKatanaDash(1, 0);
    expect(st().player.counterCooldownEnd).toBe(st().player.katanaDashCooldownEnd);
  });
});
