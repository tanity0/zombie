// 幻影の装備・スキルの総点検(社長「なぜ装備のステータス上乗せされてないの?ちゃんとして」2026-11-10・社長承認で幻影全体へ)。
// どの幻影でも、記録(ビルド)の装備とスキルがプレイヤーと同じ式で効くこと(playerBuild「装備の効果は100%持ち物から引ける」)。
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { useGameStore, combatActorPlayer, playerMoveStatMult, skillLevel } from '../store/gameStore';
import { spawnEnemyAt } from './enemyUtils';
import { uniquePhantomSpec } from '../data/uniquePhantoms';
import { FIXED_GUARDIANS } from '../data/fixedGuardians';
import { setPhantomIdentity } from './phantomIdentity';
import { guardianPhantomHealth } from '../config/bossHealth';
import {
  phantomMeleeDamage, phantomBrawlerDamage, phantomMoveSpeed, phantomAtkMults, actorGunFor, actorMeleeFor, runPhantomTick, createPhantomTickState, NOOP_PHANTOM_SFX,
} from './phantomTick';
import { phantomBrawlerStrikerMult, phantomBrawlerLevelOf } from './phantomBrawlerTick';
import { brawlerSpeedDamageMult, brawlerTimeKeeperDiscount } from './brawlerSkills';
import { brawlerTechCost, brawlerPointCap, brawlerStageSpec } from './brawler';
import { effectiveReloadMs, effectiveMagSize } from './weaponUtils';
import { snapshotPlayerBuild } from './playerBuild';
import { clearGhostBuildCache } from './ghostBuild';
import { aggregateEquipBonus } from '../data/equipment';
import { PVP_DAMAGE_SCALE } from './phantomScript';
import { setTreesDisabled } from '../world/trees';
import { setTorchesDisabled } from '../world/torches';
import type { Enemy } from '../types/game';
import type { PlayerProfile } from './playerTraits';

const GT = 10_000_000;
const ORIGIN = 50_000;
const BASE_SPEED = 130 * (2 / 3); // ENEMY_STATS['guardian-phantom'].speed に敵の係数(2/3)が掛かった値=プレイヤー並み

const place = (profile: PlayerProfile, unique?: 'brawler', playerOffsetX = 3000): Enemy => {
  setPhantomIdentity({ name: profile.srcName ?? 'x', profile, source: unique ? 'unique' : 'fixed' });
  const e = spawnEnemyAt('guardian-phantom', ORIGIN, ORIGIN, GT);
  Object.assign(e, { phantomBuild: profile.snapshot, dormant: false, bossState: 'chase', ...(unique ? { phantomUnique: unique } : {}) });
  const pl = useGameStore.getState().player;
  e.health = e.maxHealth = guardianPhantomHealth(pl.ddaBaseHp, e.phantomBuild?.maxHealth); // スポーンと同じ式
  useGameStore.setState(s => ({
    enemies: [e], projectiles: [], gameTime: GT,
    player: { ...s.player, x: e.x + e.width / 2 + playerOffsetX, y: e.y + e.height / 2 - s.player.height / 2, health: 9999, maxHealth: 9999, invulnerable: false, invulnerableTime: 0 },
  }));
  return e;
};
const onlineProfile = (): PlayerProfile => {
  // 実データの人格(オンラインの記録と同じ作り=snapshotPlayerBuild)。足・リロード・クリの装備+ランナー・クイックリロード。
  const eq = { body: 'body-mobility-2', arms: 'arms-handling-3', accessory: 'accessory-crit-2' } as const;
  const p0 = useGameStore.getState().player;
  const live = { ...p0, equipment: { ...eq }, equipBonus: aggregateEquipBonus(eq),
    skills: ['runner', 'quick-reload'] as never, skillLevels: { runner: 2, 'quick-reload': 2 } as never, magBonus: 2, reloadMult: 0.8, critChance: 0.03 };
  const hay = FIXED_GUARDIANS.find(g => g.id === 'hayase')!.profile;
  return { ...hay, srcName: 'online', srcClass: 'warrior', snapshot: snapshotPlayerBuild(live) };
};

describe('幻影の装備・スキルが効く(実行時の値)', () => {
  beforeEach(() => { useGameStore.getState().resetGame('warrior'); setTreesDisabled(true); setTorchesDisabled(true); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('体力: 記録の体力(クラス+装備)を使う=プレイヤーの体力に引きずられない', () => {
    useGameStore.setState(s => ({ player: { ...s.player, ddaBaseHp: 999 } }));
    expect(place(uniquePhantomSpec('brawler').profile, 'brawler').maxHealth).toBe(250); // ストライカー130+武将の鎧120
    const hay = FIXED_GUARDIANS.find(g => g.id === 'hayase')!.profile;
    expect(place(hay).maxHealth).toBe(hay.snapshot!.maxHealth);
  });

  it('移動速度: 素の足 × 記録の装備・スキルの足の速さ(拳鬼=武将の鎧×1.25)・記録の無い幻影は素の足のまま', () => {
    const k = place(uniquePhantomSpec('brawler').profile, 'brawler');
    expect(phantomMoveSpeed(k, GT)).toBeCloseTo(BASE_SPEED * 1.25, 3);
    const hay = place(FIXED_GUARDIANS.find(g => g.id === 'hayase')!.profile);
    const a = combatActorPlayer(hay.id)!;
    expect(phantomMoveSpeed(hay, GT)).toBeCloseTo(BASE_SPEED * playerMoveStatMult(a, GT), 3);
    expect(playerMoveStatMult(a, GT)).toBeGreaterThan(1.2);
    // 実際に動く速さ(遠いプレイヤーへ1.4秒歩かせた最大の速さ)
    // ★時計と乱数を固定する: 敵の id は `enemy-<type>-${Date.now()}-${Math.random()}` で、頭脳のマイクロリズム
    //   (decideGhost の専用乱数流)は hashSeed(id) をシードにする。素のままだと実行ごとにシードが変わり、
    //   約8%の id で 1.4秒の間ずっと様子見/緩い歩きになって最大速度が届かない(負荷時に落ちるように見えていた正体)。
    //   壁時計はシミュ時刻に合わせる(本番の nowMs=Date.now() と同じ時計にそろえる)。乱数は 0.5 固定
    //   (0.999 固定だとこの1.4秒で歩き出さない=速さを測れない)。
    let gt = GT;
    vi.spyOn(Date, 'now').mockImplementation(() => gt);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const kk = place(uniquePhantomSpec('brawler').profile, 'brawler');
    const st = createPhantomTickState();
    let maxV = 0;
    for (let i = 0; i < 90; i++) {
      gt += 16; useGameStore.setState({ gameTime: gt });
      runPhantomTick(useGameStore.getState().enemies[0], st, gt, 0.016, 1, gt, NOOP_PHANTOM_SFX, () => 0.999);
      const c = useGameStore.getState().enemies[0]; maxV = Math.max(maxV, Math.hypot(c.vx ?? 0, c.vy ?? 0));
    }
    expect(kk.id).toBe(useGameStore.getState().enemies[0].id);
    expect(maxV).toBeGreaterThan(BASE_SPEED * 1.25 * 0.97);
    // 記録の無い(旧来の)幻影は素の足のまま
    const bare = spawnEnemyAt('guardian-phantom', ORIGIN, ORIGIN, GT);
    useGameStore.setState({ enemies: [bare] });
    expect(phantomMoveSpeed(bare, GT)).toBeCloseTo(BASE_SPEED, 5);
  });

  it('拳鬼の与ダメージ: 格闘Lv3の土台38(ナイフの22は見ない)×武将の小手1.5 × ストライカーの素手1.5 × 足の速さ1.25 × 段の倍率 × 対人0.2(1回だけ)', () => {
    const e = place(uniquePhantomSpec('brawler').profile, 'brawler', 40);
    const a = combatActorPlayer(e.id)!;
    expect(phantomMeleeDamage(1, e.id)).toBeCloseTo(22 * 1.5, 5); // 普通の近接(格闘以外)は記録のナイフのまま
    expect(phantomBrawlerLevelOf(e)).toBe(3);
    expect(phantomBrawlerDamage(1, e.id, phantomBrawlerLevelOf(e))).toBeCloseTo(38 * 1.5, 5); // 格闘=格闘のLvの土台(社長指示2026-11-29)
    expect(phantomBrawlerStrikerMult(a.characterClass)).toBe(1.5);
    expect(brawlerSpeedDamageMult(playerMoveStatMult(a, GT))).toBeCloseTo(1.25, 5);
    // 実際に当たった1発目(会心なし)の削り=1段目の式どおり
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    const st = createPhantomTickState();
    let gt = GT; const drops: number[] = [];
    let hp = useGameStore.getState().player.health;
    for (let i = 0; i < 120 && drops.length < 1; i++) {
      gt += 16; useGameStore.setState({ gameTime: gt });
      runPhantomTick(useGameStore.getState().enemies[0], st, gt, 0.016, 1, gt, NOOP_PHANTOM_SFX, () => 0.999);
      const now = useGameStore.getState().player.health;
      if (now < hp) drops.push(hp - now);
      hp = now;
    }
    const stage1 = 38 * 1.5 * 1.5 * 1.25 * brawlerStageSpec(1).mult * PVP_DAMAGE_SCALE;
    expect(drops[0]).toBeCloseTo(stage1, 1);
  });

  it('拳鬼の格闘の土台は記録のナイフの種類で変わらない(普通の近接はナイフどおり)', () => {
    const e = place(uniquePhantomSpec('brawler').profile, 'brawler', 40);
    const lv = phantomBrawlerLevelOf(e);
    const brA = phantomBrawlerDamage(1, e.id, lv);
    const knA = phantomMeleeDamage(1, e.id);
    useGameStore.setState(st => ({ enemies: st.enemies.map(x => (x.id === e.id ? { ...x, phantomBuild: { ...x.phantomBuild!, meleeKey: 'anti-mutant-knife-t5' } } : x)) }));
    clearGhostBuildCache(); // 武器は id ごとに覚えている=記録を替えたので作り直させる
    expect(phantomMeleeDamage(1, e.id)).not.toBeCloseTo(knA, 5); // ナイフを替えた事が効いている
    expect(phantomBrawlerDamage(1, e.id, lv)).toBeCloseTo(brA, 9);
    expect([1, 2, 3].map(l => phantomBrawlerDamage(1, e.id, l) / phantomBrawlerDamage(1, e.id, 1))).toEqual([1, 28 / 20, 38 / 20]);
  });

  it('会心: 近接=武器+本体(プレイヤーの近接と同じ式・装備のクリは銃だけ)/銃=武器+本体+装備のクリ', () => {
    const e = place(uniquePhantomSpec('brawler').profile, 'brawler');
    const a = combatActorPlayer(e.id)!;
    expect((actorMeleeFor(e.id)?.critChance ?? 0) + a.critChance).toBeCloseTo(0.12, 5); // ファイティングナイフ
    const gun = actorGunFor(e.id)!;
    expect(phantomAtkMults(e.id, gun, GT).critChance).toBeCloseTo((gun.critChance ?? 0) + 0.08, 5); // 武将の兜
  });

  it('拳鬼のスキル: タイムキーパーLv3(技の値段)・オーバークロックLv3・格闘Lv3(技ポイントの上限)', () => {
    const e = place(uniquePhantomSpec('brawler').profile, 'brawler');
    const a = combatActorPlayer(e.id)!;
    expect(skillLevel(a, 'time-keeper')).toBe(3);
    expect(skillLevel(a, 'overclock')).toBe(3);
    expect(brawlerTechCost('kiko', false, brawlerTimeKeeperDiscount('kiko', skillLevel(a, 'time-keeper')))).toBeLessThan(brawlerTechCost('kiko', false, 0));
    expect(e.phantomBuild?.subWeaponLevels?.brawler).toBe(3);
    expect(brawlerPointCap(3)).toBeGreaterThan(brawlerPointCap(1));
  });

  it('銃: 記録の装備・スキルのリロードと弾倉が実際に効く(旧=中立の主語で素の値だった)', () => {
    const e = place(onlineProfile());
    const a = combatActorPlayer(e.id)!;
    const gun = actorGunFor(e.id)!;
    const wantReload = effectiveReloadMs(gun, a);
    const wantMag = effectiveMagSize(gun, a);
    expect(wantReload).toBeLessThan(effectiveReloadMs(gun, { ...a, skills: [], skillLevels: {}, reloadMult: 1, equipBonus: undefined } as never));
    // 弾倉を空にして1tick=リロード開始。終わりの時刻=記録のリロード。
    const st = createPhantomTickState();
    st.activeId = e.id; // 出現の時の初期化(銃の持ち替え)を済ませた扱い
    st.gun = { ...gun, magazine: 0 };
    const now = 5_000_000;
    const t1 = GT + 5000; // 出現の立ち上がりの後
    useGameStore.setState({ gameTime: t1 });
    runPhantomTick(useGameStore.getState().enemies[0], st, t1, 0.016, 1, now, NOOP_PHANTOM_SFX, () => 0.999);
    expect(st.reloadEndsAt - now).toBeCloseTo(wantReload, 0);
    useGameStore.setState({ gameTime: t1 + 16 });
    runPhantomTick(useGameStore.getState().enemies[0], st, t1 + 16, 0.016, 1, st.reloadEndsAt + 1, NOOP_PHANTOM_SFX, () => 0.999);
    expect(st.gun?.magazine).toBe(wantMag);
    expect(wantMag).toBeGreaterThan(gun.magSize ?? 0); // 記録の magBonus が乗る
  });
});
