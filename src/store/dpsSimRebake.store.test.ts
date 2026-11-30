// DPS部屋の「走らせたまま設定を変える」の焼き直し(utils/dpsSimRebake)が、出撃し直した時の焼き込み(resetGame の sim の枝)と
// ビルドの欄で一致することを止める(焼き込みの側だけ変わって黙ってずれるのを防ぐ・実装精度の規律4)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;
(globalThis as unknown as { window: unknown }).window = {
  location: { search: '?dpssim=1' }, localStorage: storage, addEventListener: () => {}, removeEventListener: () => {},
};
(globalThis as unknown as { localStorage: Storage }).localStorage = storage;

const { useGameStore } = await import('./gameStore');
const { installPracticeGuard } = await import('../utils/practiceGuard');
const flag = await import('../utils/dpsSimFlag');
const cfg = await import('../utils/dpsSimConfig');
const { rebakeDpsSimPlayer } = await import('../utils/dpsSimRebake');
const { dpsSimProbe, dpsSimBossesForStage, dpsSimConfigDiff } = await import('../utils/dpsSim');
const { getActiveGun } = await import('../utils/weaponUtils');
type Conf = import('../utils/dpsSimConfig').DpsSimConfig;
type P = import('../types/game').Player;

const begin = (c: Partial<Conf>): P => {
  const conf = cfg.normalizeDpsSimConfig(c);
  flag.setDpsSimRuntime(cfg.buildDpsSimRuntime(conf));
  flag.setDpsSimInjection(cfg.buildDpsSimInjection(conf));
  useGameStore.getState().resetGame(conf.characterClass);
  return useGameStore.getState().player;
};

/** ビルドの欄(武器はキーで比べる=idは作るたびに違う)。 */
const buildFields = (p: P) => ({
  weapons: p.weapons.map(w => [w.key, w.isMelee, w.magazine]),
  active: getActiveGun(p)?.key,
  maxHealth: p.maxHealth, level: p.level, experienceToNextLevel: p.experienceToNextLevel,
  growthAtkMult: p.growthAtkMult, levelAtkMult: p.levelAtkMult, masteryMult: p.masteryMult, masteryLoadoutMult: p.masteryLoadoutMult,
  growthScoreMult: p.growthScoreMult, growthAmmoMax: p.growthAmmoMax, growthGoldMult: p.growthGoldMult, growthXpMult: p.growthXpMult,
  growthCounterAcceptMs: p.growthCounterAcceptMs, ddaBaseHp: p.ddaBaseHp, scrapMult: p.scrapMult,
  subWeapons: p.subWeapons, startingSubWeapons: p.startingSubWeapons, subWeaponLevels: p.subWeaponLevels,
  skills: p.skills, skillLevels: p.skillLevels, equipment: p.equipment, equipBonus: p.equipBonus,
});

const A: Partial<Conf> = { characterClass: 'rogue', gunKey: 'handgun-t1', meleeKey: 'knife-t1', subs: [{ key: 'katana', level: 1 }] };
const B: Partial<Conf> = {
  characterClass: 'rogue', gunKey: 'rifle-t3', gunKey2: 'shotgun-t2', meleeKey: 'machete-t3',
  subs: [{ key: 'brawler', level: 2 }, { key: 'whip', level: 3 }], skills: [{ key: 'berserker', level: 2 }, { key: 'crit-up', level: 3 }],
  equipment: { body: 'body-protection-2', arms: 'arms-firepower-4', accessory: '' },
  masteryLevel: 7, upgrades: { attack: 5, health: 3, ammo: 2, counter: 4, scrap: 1, gold: 2, xp: 1 }, playerLevel: 12, attackCards: 3,
};

beforeEach(() => { installPracticeGuard(); });
afterEach(() => { flag.setDpsSimRuntime(null); flag.setDpsSimInjection(null); });

describe('走らせたまま設定を変える(焼き直し)', () => {
  it('焼き直した player のビルドの欄は、同じ設定で出撃し直した player と一致する', () => {
    const fresh = buildFields(begin(B));
    const pA = begin(A);
    const rebaked = rebakeDpsSimPlayer(pA, cfg.buildDpsSimInjection(cfg.normalizeDpsSimConfig(B)));
    expect(buildFields(rebaked)).toEqual(fresh);
    // 場の状態(位置)は残す。
    expect(rebaked.x).toBe(pA.x);
    expect(rebaked.y).toBe(pA.y);
  });
  it('銃を変えると、次の1発の検算(本編の関数)がその銃の値になる=出撃し直した値と同じ', () => {
    begin({ gunKey: 'rifle-t3' });
    const want = dpsSimProbe().gun;
    begin({ gunKey: 'handgun-t1' });
    const before = dpsSimProbe().gun;
    const inj = cfg.buildDpsSimInjection(cfg.normalizeDpsSimConfig({ gunKey: 'rifle-t3' }));
    useGameStore.setState(s => ({ player: rebakeDpsSimPlayer(s.player, inj) }));
    const after = dpsSimProbe().gun;
    expect(after?.key).toBe('rifle-t3');
    expect(after?.nonCrit).toBeCloseTo(want?.nonCrit ?? NaN, 6);
    expect(after?.nonCrit).not.toBeCloseTo(before?.nonCrit ?? NaN, 3);
  });
});

describe('DPS部屋の小物(純関数)', () => {
  it('ボスの並び: 今のステージのボスが先頭', () => {
    expect(dpsSimBossesForStage('stage-ex1')[0].type).toBe('phillboss');
    expect(dpsSimBossesForStage('stage-7')[0].type).toBe('giantbat');
    expect(dpsSimBossesForStage('stage-7')[1].glenForm2).toBe(true);
    expect(dpsSimBossesForStage('stage-1').length).toBe(dpsSimBossesForStage('stage-3').length);
  });
  it('設定の差分: 変えた項目だけ', () => {
    const a = cfg.normalizeDpsSimConfig({});
    const b = cfg.normalizeDpsSimConfig({ gunKey: 'rifle-t3', area: 2 });
    expect(dpsSimConfigDiff(a, b).sort()).toEqual(['area', 'gunKey']);
  });
});
