import { describe, it, expect } from 'vitest';
import { runWeaponUnlockMode, isWeaknessLabSlotKey } from './runWeaponUnlocks';
import { WEAKNESS_LAB_SLOT_KEY, SCARECROW_SLOT_KEY, MUTANT_HERO_SLOT_KEY } from './bossPractice';

const base = { wskillAll: false, practiceSlotKey: null, masteryIgnored: false, sim: false };

describe('runWeaponUnlockMode(出撃時の武器の技・スキルの解放)', () => {
  it('弱点実験室の出撃は全部解放(熟練度を無視する出撃でも)', () => {
    expect(isWeaknessLabSlotKey(WEAKNESS_LAB_SLOT_KEY)).toBe(true);
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: WEAKNESS_LAB_SLOT_KEY, masteryIgnored: true })).toBe('all');
  });
  it('案山子など他の練習は空', () => {
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: SCARECROW_SLOT_KEY, masteryIgnored: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: MUTANT_HERO_SLOT_KEY, masteryIgnored: true })).toBe('none');
  });
  it('本編は熟練度どおり', () => {
    expect(runWeaponUnlockMode(base)).toBe('mastery');
  });
  it('ボット・ベンチ(熟練度を無視)と DPS 計測は空・?wskill=all は全部', () => {
    expect(runWeaponUnlockMode({ ...base, masteryIgnored: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, sim: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, wskillAll: true, masteryIgnored: true })).toBe('all');
  });
});
