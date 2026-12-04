// 武器の技(research/WEAPON_TECHNIQUES.md §3 受け入れ条件)の純関数: 台帳・解放・出せるか・溜め・離し・待ち・各技の数値。
import { describe, it, expect } from 'vitest';
import {
  WEAPON_TECHNIQUES, WEAPON_TECHNIQUE_KEYS, WEAPON_TECHNIQUE_TABLE, WT_CHARGE_MS, WT_GLOW_DELAY_MS, WT_COOLDOWN_MS,
  WT_HEADSHOT_STAGE_MS, WT_BURST_HALF_ANGLE_DEG, WT_FINISHING_POSTURE_PCT, WT_BLAST_POSTURE_PCT, WT_SLASH_POSTURE_PCT,
  type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import { WEAPON_SKILL_TABLE } from '../data/weaponSkills';
import { POSTURE_ATTACK_PCT, POSTURE_ATTACK_NO_CD } from './postureChip';
import {
  unlockedWeaponTechnique, weaponTechniquesForRun, weaponTechniquesAllUnlocked, weaponTechniqueOf, gunTechUsable,
  gunTechCdReady, gunTechNextReadyAt, gunTechUsesAmmo, canChargeGunTech, gunTechPress, gunTechTick, gunTechReleaseKind,
  gunTechHoldsFire, gunTechGlow, gunTechAimMoved, headshotStage, headshotMult, headshotMeter, burstFanOffsets,
  scanBeatWithBoost, fastScanBeatMs, gunTechBlastPlan, gunTechStanceDepth, scanBeatPhaseWithBoost, type GunTechChargeCtx, type GunTechCharge,
} from './weaponTechniques';

const FIRST_BATCH: WeaponTechniqueKey[] = [
  'headshot', 'full-burst', 'finishing-shot', 'quick-swap', 'charge-slash', 'impact-shot', 'ground-shot', 'curse-kill', 'fast-scan',
];
const ctx = (o: Partial<GunTechChargeCtx> = {}): GunTechChargeCtx => ({
  tech: 'headshot', cdReady: true, magazine: 3, noAmmoGun: false, reloading: false, locked: false, moveInput: false, ...o,
});
const N0 = 1_000_000;
const press = (o: Partial<GunTechChargeCtx> = {}, aim: { x: number; y: number } | null = null): GunTechCharge =>
  gunTechPress(ctx(o), N0, { id: 'g1', key: 'handgun-t1-crossbow' }, 100, aim)!;
const tickCtx = { moveInput: false, activeGunId: 'g1', health: 100, locked: false, reloading: false };

describe('台帳', () => {
  it('17の技・割り当ての銃は熟練度スキルの表と同じ集合(PHILLガンには付けない)', () => {
    expect(WEAPON_TECHNIQUE_KEYS.length).toBe(17);
    expect(Object.keys(WEAPON_TECHNIQUE_TABLE).sort()).toEqual(Object.keys(WEAPON_SKILL_TABLE).sort());
    expect(WEAPON_TECHNIQUE_TABLE['phill-revolver']).toBeUndefined();
    for (const [k, t] of Object.entries(WEAPON_TECHNIQUE_TABLE)) expect(WEAPON_TECHNIQUES[t], k).toBeDefined();
    for (const t of WEAPON_TECHNIQUE_KEYS) expect(Object.values(WEAPON_TECHNIQUE_TABLE)).toContain(t);
  });
  it('第1便で出る技は9つ(残りは「まだ出ない」)', () => {
    const impl = WEAPON_TECHNIQUE_KEYS.filter(k => WEAPON_TECHNIQUES[k].implemented).sort();
    expect(impl).toEqual([...FIRST_BATCH].sort());
  });
  it('体勢値の削りの数値は削りの台帳と同じ・1回の技で1回(待ちを見ない)', () => {
    expect(POSTURE_ATTACK_PCT['gun-tech-finishing']).toBe(WT_FINISHING_POSTURE_PCT);
    expect(POSTURE_ATTACK_PCT['gun-tech-blast']).toBe(WT_BLAST_POSTURE_PCT);
    expect(POSTURE_ATTACK_PCT['gun-tech-charge-slash']).toBe(WT_SLASH_POSTURE_PCT);
    for (const k of ['gun-tech-blast', 'gun-tech-finishing', 'gun-tech-charge-slash'] as const) expect(POSTURE_ATTACK_NO_CD.has(k)).toBe(true);
  });
});

describe('解放(§1・受け入れ1)', () => {
  it('熟練度10で解放・9以下は無し', () => {
    expect(unlockedWeaponTechnique('handgun-t1', 9)).toBeNull();
    expect(unlockedWeaponTechnique('handgun-t1', 10)).toBe('step-shot');
    expect(unlockedWeaponTechnique('phill-revolver', 10)).toBeNull();
    expect(weaponTechniquesForRun({ 'handgun-t1-crossbow': 10, 'rifle-t2': 9 })).toEqual({ 'handgun-t1-crossbow': 'headshot' });
    expect(weaponTechniquesForRun({})).toEqual({});
  });
  it('?wskill=all は台帳の銃を全部・持っているか/出せるか', () => {
    const all = weaponTechniquesAllUnlocked(Object.keys(WEAPON_TECHNIQUE_TABLE));
    expect(Object.keys(all).length).toBe(Object.keys(WEAPON_TECHNIQUE_TABLE).length);
    const p = { weaponTechniques: { 'handgun-t1': 'step-shot' as const, 'handgun-t1-crossbow': 'headshot' as const } };
    expect(weaponTechniqueOf(p, 'handgun-t1')).toBe('step-shot');
    expect(gunTechUsable(p, 'handgun-t1')).toBeNull(); // 第2便=まだ出ない
    expect(gunTechUsable(p, 'handgun-t1-crossbow')).toBe('headshot');
    expect(gunTechUsable({ weaponTechniques: {} }, 'handgun-t1-crossbow')).toBeNull(); // 練習・疑似プレイヤー=空
  });
});

describe('再使用(§1・受け入れ3)', () => {
  it('銃ごと10秒(gameTime)・記録が無ければ溜まっている', () => {
    expect(gunTechCdReady(undefined, 'a', 0)).toBe(true);
    const at = gunTechNextReadyAt(5000);
    expect(at).toBe(5000 + WT_COOLDOWN_MS);
    const m = { a: at };
    expect(gunTechCdReady(m, 'a', at - 1)).toBe(false);
    expect(gunTechCdReady(m, 'a', at)).toBe(true);
    expect(gunTechCdReady(m, 'b', 0)).toBe(true); // 別の銃は別
  });
  it('弾: 1発(全弾発射は呼び手が残り全部)・早替え/呪い殺す/高速スキャンは使わない', () => {
    expect(gunTechUsesAmmo('headshot')).toBe(true);
    expect(gunTechUsesAmmo('quick-swap')).toBe(false);
    expect(gunTechUsesAmmo('curse-kill')).toBe(false);
    expect(gunTechUsesAmmo('fast-scan')).toBe(false);
  });
});

describe('出せるか(§1・受け入れ2)', () => {
  it('弾倉0・装填中・待ち中・撃てない間・移動の入力・未解放では溜めない', () => {
    expect(canChargeGunTech(ctx())).toBe(true);
    expect(canChargeGunTech(ctx({ magazine: 0 }))).toBe(false);
    expect(canChargeGunTech(ctx({ reloading: true }))).toBe(false);
    expect(canChargeGunTech(ctx({ cdReady: false }))).toBe(false);
    expect(canChargeGunTech(ctx({ locked: true }))).toBe(false);
    expect(canChargeGunTech(ctx({ moveInput: true }))).toBe(false);
    expect(canChargeGunTech(ctx({ tech: null }))).toBe(false);
    expect(canChargeGunTech(ctx({ beamBusy: true }))).toBe(false);
  });
  it('弾を持たない銃は弾倉の条件なし・呪い殺すは回る弾が0なら出せない', () => {
    expect(canChargeGunTech(ctx({ tech: 'fast-scan', magazine: 0, noAmmoGun: true }))).toBe(true);
    expect(canChargeGunTech(ctx({ tech: 'curse-kill', magazine: 0, noAmmoGun: true, orbitBullets: 0 }))).toBe(false);
    expect(canChargeGunTech(ctx({ tech: 'curse-kill', magazine: 0, noAmmoGun: true, orbitBullets: 3 }))).toBe(true);
  });
});

describe('溜めと離し(§1・§1b・受け入れ1)', () => {
  it('0.5秒未満は今まで通り・0.5秒以上は技', () => {
    const c = press();
    expect(gunTechReleaseKind(c, N0 + WT_CHARGE_MS - 1)).toBe('normal');
    expect(gunTechReleaseKind(c, N0 + WT_CHARGE_MS)).toBe('tech');
    expect(gunTechReleaseKind(null, N0 + 5000)).toBe('normal');
  });
  it('動いたら溜めは消える(離しは今まで通り)・PC はカーソル 24px 以上', () => {
    const c = press({}, { x: 100, y: 100 });
    expect(gunTechTick(c, N0 + 100, { ...tickCtx, moveInput: true }).charge).toBeNull();
    expect(gunTechTick(c, N0 + 100, { ...tickCtx, aim: { x: 123, y: 100 } }).charge).not.toBeNull();
    expect(gunTechTick(c, N0 + 100, { ...tickCtx, aim: { x: 124, y: 100 } }).charge).toBeNull();
    expect(gunTechAimMoved(null, { x: 999, y: 999 })).toBe(false); // タッチ・パッドはカーソルを見ない
  });
  it('被弾・持ち替え・撃てなくなった・装填が始まった=消える(0.5秒以上なら何も出さない)', () => {
    const c = press();
    for (const bad of [{ health: 90 }, { activeGunId: 'g2' }, { locked: true }, { reloading: true }]) {
      const r = gunTechTick(c, N0 + 100, { ...tickCtx, ...bad });
      expect(r.charge?.dead).toBe(true);
      expect(gunTechReleaseKind(r.charge, N0 + 200)).toBe('normal');
      expect(gunTechReleaseKind(r.charge, N0 + 800)).toBe('none');
      expect(gunTechHoldsFire(r.charge, N0 + 300)).toBe(false);
    }
  });
  it('溜まった瞬間に1度だけ合図', () => {
    const c = press();
    expect(gunTechTick(c, N0 + 499, tickCtx).ready).toBe(false);
    const r = gunTechTick(c, N0 + 500, tickCtx);
    expect(r.ready).toBe(true);
    expect(gunTechTick(r.charge, N0 + 520, tickCtx).ready).toBe(false);
  });
  it('溜め中(0.15秒以降)だけオート射撃を止める・光は0.15秒まで0', () => {
    const c = press();
    expect(gunTechHoldsFire(c, N0 + WT_GLOW_DELAY_MS - 1)).toBe(false);
    expect(gunTechHoldsFire(c, N0 + WT_GLOW_DELAY_MS)).toBe(true);
    expect(gunTechGlow(c, N0 + WT_GLOW_DELAY_MS).level).toBe(0);
    const a = gunTechGlow(c, N0 + 200).level, b = gunTechGlow(c, N0 + 350).level;
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(gunTechGlow(c, N0 + 600).ready).toBe(true);
    expect(gunTechGlow(c, N0 + 600).level).toBeGreaterThanOrEqual(1);
  });
  it('PC とタッチで同じ結果(カーソルが動かなければ同じ溜め・同じ離し)', () => {
    const t = press({}, null), pc = press({}, { x: 50, y: 50 });
    for (const ms of [100, 499, 500, 1200]) {
      const rt = gunTechTick(t, N0 + ms, tickCtx), rp = gunTechTick(pc, N0 + ms, { ...tickCtx, aim: { x: 50, y: 50 } });
      expect(!!rp.charge).toBe(!!rt.charge);
      expect(gunTechReleaseKind(rp.charge, N0 + ms)).toBe(gunTechReleaseKind(rt.charge, N0 + ms));
    }
  });
});

describe('各技の数値(§2)', () => {
  it('ヘッドショット: 0.5/1.1/1.7秒で ×3/×5/×8', () => {
    expect(WT_HEADSHOT_STAGE_MS).toEqual([500, 1100, 1700]);
    expect(headshotMult(headshotStage(499))).toBe(1);
    expect(headshotMult(headshotStage(500))).toBe(3);
    expect(headshotMult(headshotStage(1099))).toBe(3);
    expect(headshotMult(headshotStage(1100))).toBe(5);
    expect(headshotMult(headshotStage(1700))).toBe(8);
    expect(headshotMult(headshotStage(9000))).toBe(8);
    expect(headshotMeter(250)).toEqual({ stage: 0, frac: 0.5 });
    expect(headshotMeter(1700).frac).toBe(1);
  });
  it('全弾発射: 扇 ±25° を端から端へ・1発は中心', () => {
    expect(burstFanOffsets(0)).toEqual([]);
    expect(burstFanOffsets(1)).toEqual([0]);
    const o = burstFanOffsets(5);
    const h = (WT_BURST_HALF_ANGLE_DEG * Math.PI) / 180;
    expect(o[0]).toBeCloseTo(-h);
    expect(o[4]).toBeCloseTo(h);
    expect(o[2]).toBeCloseTo(0);
  });
  it('高速スキャン: 間は拍の間隔 ÷1.5(0.6→0.4秒)・終われば通常の番号', () => {
    expect(fastScanBeatMs(600)).toBeCloseTo(400);
    const boost = { at: 10_000, until: 15_000, seq: 1 };
    const b0 = scanBeatWithBoost(10_000, 600, boost);
    expect(scanBeatWithBoost(10_399, 600, boost)).toBe(b0);
    expect(scanBeatWithBoost(10_400, 600, boost)).toBe(b0 + 1);
    expect(scanBeatWithBoost(15_000, 600, boost)).toBe(Math.floor(15_000 / 600));
    expect(scanBeatWithBoost(9_000, 600, null)).toBe(15);
  });
  it('衝撃弾・地面撃ち・呪い殺す(§5 #3): 雑魚だけ止める/浮かせる・強個体とボスは止めず体勢5%', () => {
    expect(gunTechBlastPlan('mob', true)).toEqual({ interrupt: true, lift: 'force', posturePct: 0 });
    expect(gunTechBlastPlan('mob', false)).toEqual({ interrupt: true, lift: 'none', posturePct: 0 });
    expect(gunTechBlastPlan('strong', true)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
    expect(gunTechBlastPlan('boss', true)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
    expect(gunTechBlastPlan('boss', false)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
  });
  it('高速スキャンの間は HUD・足元の拍の位置も速い拍で数える', () => {
    const boost = { at: 10_000, until: 15_000 };
    expect(scanBeatPhaseWithBoost(10_200, 600, boost)).toEqual({ phase: 0.5, beatMs: 400 });
    expect(scanBeatPhaseWithBoost(15_300, 600, boost)).toEqual({ phase: 0.5, beatMs: 600 });
    expect(scanBeatPhaseWithBoost(300, 600, null).phase).toBe(0.5);
  });
});

describe('溜め斬りの踏み込み', () => {
  it('向いている方へ30pxを120msで・加速→減速(正弦の1山)で進む', async () => {
    const { gunTechSlashStepPatch, WT_SLASH_STEP_PX, WT_SLASH_STEP_MS } = await import('./weaponTechniques');
    const { brawlerStepFactor } = await import('./brawler');
    const pt = gunTechSlashStepPatch({ x: 0, y: -2 }, N0);
    expect(pt.lungeShape).toBe('step');
    expect(pt.lungeUntil - N0).toBe(WT_SLASH_STEP_MS);
    expect(pt.lungeVx).toBeCloseTo(0, 6);
    expect(pt.lungeVy).toBeLessThan(0);
    // movePlayer と同じ形で積分すると 30px 進む(出だしと終わりは速さ0)。
    let d = 0;
    const steps = 1200;
    for (let i = 0; i < steps; i++) d += Math.abs(pt.lungeVy) * brawlerStepFactor((i + 0.5) / steps) * (WT_SLASH_STEP_MS / 1000 / steps);
    expect(d).toBeCloseTo(WT_SLASH_STEP_PX, 1);
    expect(brawlerStepFactor(0)).toBe(0);
    // 向きが無い時は右へ
    expect(gunTechSlashStepPatch(null, N0).lungeVx).toBeGreaterThan(0);
  });
});

describe('溜めの構え(絵だけ・抉り打ちと同じ沈み)', () => {
  it('0.15秒までは0・そこから加減速で1へ・消えたら戻る', async () => {
    const { brawlerGougeChargeSink, initialBrawlerState } = await import('./brawler');
    const c = press();
    expect(gunTechStanceDepth(c, null, N0 + WT_GLOW_DELAY_MS)).toBe(0);
    // 抉り打ちと同じ深さ(同じ時刻)
    const bs = { ...initialBrawlerState(), gougePressAt: N0, gougeChargeAt: N0, gougeDead: false, gougeWait: false };
    for (const ms of [200, 230, 290, 400]) expect(gunTechStanceDepth(c, null, N0 + ms)).toBeCloseTo(brawlerGougeChargeSink(bs, N0 + ms), 6);
    expect(gunTechStanceDepth(c, null, N0 + 600)).toBe(1);
    const end = { at: N0 + 600, sink: 1 };
    expect(gunTechStanceDepth(null, end, N0 + 600)).toBe(1);
    expect(gunTechStanceDepth(null, end, N0 + 630)).toBeGreaterThan(0);
    expect(gunTechStanceDepth(null, end, N0 + 630)).toBeLessThan(1);
    expect(gunTechStanceDepth(null, end, N0 + 800)).toBe(0);
  });
  it('戻りは入りの55%の長さで、8%だけ行き過ぎてから0に落ち着く(入りは抉り打ちと同じのまま)', async () => {
    const { BRAWLER_GOUGE_STANCE_EASE_MS } = await import('./brawler');
    const end = { at: N0, sink: 1 };
    const backMs = BRAWLER_GOUGE_STANCE_EASE_MS * 0.55;
    let min = 1;
    for (let t = 0; t <= backMs; t += 1) min = Math.min(min, gunTechStanceDepth(null, end, N0 + t));
    expect(min).toBeCloseTo(-0.08, 2);
    expect(gunTechStanceDepth(null, end, N0 + Math.ceil(backMs))).toBe(0);
  });
});
