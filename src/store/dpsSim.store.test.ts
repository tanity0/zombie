// DPSシミュレーションモード(research/DPS_SIM_PLAN.md)の出撃時の差し込みの配線テスト(実装精度の規律4)。
// 受け入れ条件: ②記録に何も書かない ③設定がダメージの材料(熟練度・強化・カード・装備・武器・サブ・スキル・Lv)に反映される。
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
const { masteryMultOf } = await import('../utils/mastery');
const { growthAttackMult } = await import('../utils/playerUpgrades');
const { STAT_CARD_ATK } = await import('../utils/upgradeUtils');
const { getActiveGun } = await import('../utils/weaponUtils');
const { getGuns } = await import('../utils/weaponUtils');
const { spawnEnemyAt } = await import('../utils/enemyUtils');
const { withMastery } = await import('../utils/masteryRun');

const begin = (c: Partial<import('../utils/dpsSimConfig').DpsSimConfig>) => {
  const conf = cfg.normalizeDpsSimConfig(c);
  flag.setDpsSimRuntime(cfg.buildDpsSimRuntime(conf));
  flag.setDpsSimInjection(cfg.buildDpsSimInjection(conf));
  useGameStore.getState().resetGame(conf.characterClass);
  return useGameStore.getState().player;
};

beforeEach(() => { installPracticeGuard(); });
afterEach(() => { flag.setDpsSimRuntime(null); flag.setDpsSimInjection(null); });

describe('出撃時の差し込み(resetGame の焼き込み)', () => {
  it('武器・サブ・スキル・装備・Lv・熟練度・強化・カードが設定どおりに焼かれる', () => {
    const p = begin({
      characterClass: 'rogue', gunKey: 'rifle-t3', meleeKey: 'machete-t3',
      subs: [{ key: 'katana', level: 3 }], skills: [{ key: 'berserker', level: 2 }, { key: 'crit-up', level: 3 }],
      equipment: { body: 'body-protection-2', arms: 'arms-firepower-4', accessory: '' },
      masteryLevel: 10, upgrades: { attack: 5 }, playerLevel: 12, attackCards: 3,
    });
    expect(getActiveGun(p)?.key).toBe('rifle-t3');
    expect(p.weapons.find(w => w.isMelee)?.key).toBe('machete-t3');
    expect(p.subWeapons).toEqual(['katana']);
    expect(p.subWeaponLevels.katana).toBe(3);
    expect(p.skills).toEqual(['berserker', 'crit-up']);
    expect(p.skillLevels.berserker).toBe(2);
    expect(p.equipment.arms).toBe('arms-firepower-4');
    expect(p.equipment.body).toBe('body-protection-2');
    expect(p.level).toBe(12);
    expect(masteryMultOf(p, 'rifle-t3')).toBeCloseTo(1.9);
    expect(masteryMultOf(p, 'katana')).toBeCloseTo(1.9);
    expect(p.growthAtkMult).toBeCloseTo(growthAttackMult(5));
    expect(p.levelAtkMult).toBeCloseTo(1 + 3 * STAT_CARD_ATK);
    expect(useGameStore.getState().companionSkill).toBeNull();
  });

  it('★記録に何も書かない: 出撃・経験値・拾い物・被弾のどれも localStorage を1バイトも変えない', () => {
    store.clear();
    begin({ stageId: 'stage-3', masteryLevel: 10 });
    const st = useGameStore.getState();
    const before = st.player.experience;
    st.gainExperience(100);
    st.addPickup({ id: 'x', x: 0, y: 0, type: 'experience', value: 5 });
    const hp = useGameStore.getState().player.health;
    const hit = st.damagePlayer(50, 'test');
    expect(hit).toBe(false);
    expect(useGameStore.getState().player.health).toBe(hp);
    expect(useGameStore.getState().player.experience).toBe(before);
    expect(useGameStore.getState().pickups.some(pk => pk.id === 'x')).toBe(false);
    expect([...store.keys()]).toEqual([]);
  });

  it('sim の差し込みが無ければ従来どおり(熟練度・強化の焼き値は保存の段)', () => {
    flag.setDpsSimInjection(null);
    flag.setDpsSimRuntime(null);
    useGameStore.getState().resetGame('warrior');
    const p = useGameStore.getState().player;
    expect(p.levelAtkMult).toBe(1);
    expect(getActiveGun(p)?.key).not.toBe('rifle-t3');
  });
});

describe('足した角度の配線(2回目の発注)', () => {
  it('銃2丁目を持って出る(構えるのは1丁目)', () => {
    const p = begin({ gunKey: 'rifle-t3', gunKey2: 'shotgun-t2' });
    expect(getGuns(p).map(w => w.key)).toEqual(['rifle-t3', 'shotgun-t2']);
    expect(getActiveGun(p)?.key).toBe('rifle-t3');
  });
  it('1発の出どころ: damageEnemy の末尾で、出どころのキー・実際に減った体力(残り体力で頭打ち)を知らせる', () => {
    begin({ stageId: 'stage-1' });
    const e = spawnEnemyAt('zombie', 5000, 5000, 0);
    e.health = e.maxHealth = 50;
    useGameStore.getState().addEnemy(e);
    const got: import('../utils/dpsSimFlag').DpsSimHit[] = [];
    flag.setDpsSimHooks({ onHit: h => { got.push(h); } });
    withMastery('rifle-t3', () => useGameStore.getState().damageEnemy(e.id, 30, false, false, false, 'gun'));
    withMastery('rifle-t3', () => useGameStore.getState().damageEnemy(e.id, 999, false, true, false, 'gun'));
    flag.setDpsSimHooks({});
    expect(got.length).toBe(2);
    expect(got[0]).toMatchObject({ enemyId: e.id, key: 'rifle-t3', channel: 'gun', via: 'damageEnemy', crit: false });
    expect(got[0].real).toBeCloseTo(50 - (useGameStore.getState().enemies.find(x => x.id === e.id)?.health ?? 0) - got[1].real, 5);
    expect(got[0].real).toBeGreaterThan(0);
    expect(got[1].real).toBeGreaterThan(0);
    expect(got[1].amount).toBeGreaterThan(got[1].real); // 残り体力で頭打ち
    expect(got[0].real + got[1].real).toBeLessThanOrEqual(50);
    expect(got[1].crit).toBe(true);
  });
  it('sim でなければ出どころを知らせない(本編は何も変わらない)', () => {
    flag.__setDpsSimRunForTest(false);
    try {
      flag.setDpsSimInjection(null); flag.setDpsSimRuntime(null);
      useGameStore.getState().resetGame('warrior');
      const e = spawnEnemyAt('zombie', 5000, 5000, 0);
      useGameStore.getState().addEnemy(e);
      let n = 0;
      flag.setDpsSimHooks({ onHit: () => { n++; } });
      useGameStore.getState().damageEnemy(e.id, 5, false, false, false, 'gun');
      flag.setDpsSimHooks({});
      expect(n).toBe(0);
    } finally { flag.__setDpsSimRunForTest(null); }
  });
});
