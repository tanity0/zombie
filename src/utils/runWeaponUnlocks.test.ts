import { describe, it, expect } from 'vitest';
import { runWeaponUnlockMode, isWeaknessLabSlotKey } from './runWeaponUnlocks';
import { WEAKNESS_LAB_SLOT_KEY, SCARECROW_SLOT_KEY, MUTANT_HERO_SLOT_KEY } from './bossPractice';

const base = { wskillAll: false, practiceSlotKey: null, masteryIgnored: false, sim: false, measurement: false };

describe('runWeaponUnlockMode(出撃時の武器の技・スキルの解放)', () => {
  it('弱点実験室の出撃は全部解放(熟練度を無視する出撃でも)', () => {
    expect(isWeaknessLabSlotKey(WEAKNESS_LAB_SLOT_KEY)).toBe(true);
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: WEAKNESS_LAB_SLOT_KEY, masteryIgnored: true })).toBe('all');
  });
  it('案山子・変異体の練習は本番と同じ熟練度どおり', () => {
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: SCARECROW_SLOT_KEY, masteryIgnored: true })).toBe('mastery');
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: MUTANT_HERO_SLOT_KEY, masteryIgnored: true })).toBe('mastery');
  });
  it('本編は熟練度どおり', () => {
    expect(runWeaponUnlockMode(base)).toBe('mastery');
  });
  it('ボット・ボスメーカー等の計測路と DPS 計測は空(練習の枠があっても)', () => {
    expect(runWeaponUnlockMode({ ...base, masteryIgnored: true, measurement: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: SCARECROW_SLOT_KEY, masteryIgnored: true, measurement: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, sim: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, practiceSlotKey: MUTANT_HERO_SLOT_KEY, masteryIgnored: true, sim: true })).toBe('none');
  });
  it('練習の枠の無い熟練度無視の出撃は空・?wskill=all は全部', () => {
    expect(runWeaponUnlockMode({ ...base, masteryIgnored: true })).toBe('none');
    expect(runWeaponUnlockMode({ ...base, wskillAll: true, masteryIgnored: true, measurement: true })).toBe('all');
  });
});
