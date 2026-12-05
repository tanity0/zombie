// 武器の技(research/WEAPON_TECHNIQUES.md §3 受け入れ条件)の純関数: 台帳・解放・出せるか・溜め・離し・待ち・各技の数値。
import { describe, it, expect } from 'vitest';
import {
  WEAPON_TECHNIQUES, WEAPON_TECHNIQUE_KEYS, WEAPON_TECHNIQUE_TABLE, WT_CHARGE_MS, WT_GLOW_DELAY_MS, WT_COOLDOWN_MS,
  WT_HEADSHOT_STAGE_MS, WT_BURST_HALF_ANGLE_DEG, WT_FINISHING_POSTURE_PCT, WT_BLAST_POSTURE_PCT, WT_SLASH_POSTURE_PCT,
  WT_LOB_FORWARD_PX, WT_METEOR_COUNT, WT_METEOR_RING_PX, WT_STEP_ARC_PX, WT_STEP_MS, WT_STAY_GOLD_AIR_MS, WT_STAY_GOLD_DIST_PX, WT_STAY_GOLD_PEAK_PX,
  WT_FAST_SCAN_EASE_MS, WT_FAST_SCAN_RATE,
  type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import { WEAPON_SKILL_TABLE } from '../data/weaponSkills';
import { POSTURE_ATTACK_PCT, POSTURE_ATTACK_NO_CD } from './postureChip';
import { stepShotPose, stepShotRollSign, stepShotSlow } from './weaponTechniques';
import { computeTimeSlowScale } from './timeSlowCurve';
import { WT_STEP_PEAK_PX, WT_STEP_SLOW_SCALE } from '../data/weaponTechniques';
import {
  unlockedWeaponTechnique, weaponTechniquesForRun, weaponTechniquesAllUnlocked, weaponTechniqueOf, gunTechUsable,
  gunTechCdReady, gunTechNextReadyAt, gunTechCooldownMs, gunTechUsesAmmo, canChargeGunTech, gunTechPress, gunTechTick, gunTechReleaseKind,
  gunTechHoldsFire, gunTechReleaseBlocked, gunTechGlow, gunTechAimMoved, headshotStage, headshotMult, headshotMeter, burstFanOffsets,
  scanBeatWithBoost, gunTechBlastPlan, gunTechStanceDepth, scanBeatPhaseWithBoost, type GunTechChargeCtx, type GunTechCharge,
  scanBeatCount, scanBoostRetarget, scanBoostLevel, scanBoostActive, fastScanCharging, gunTechNoCooldown, SCAN_BOOST_IDLE, type ScanBoostClock,
  bellSpeed, bellProgress, lobTarget, lobPoint, meteorRingPoints, meteorLandDelayMs, METEOR_LAND_STAGGER_MS, stepShotPlan, stepShotVelocity, stepShotOffset, stayGoldDir, stayGoldVelocity,
  stayGoldPose, stayGoldShotTimes, gazeBeamParams, insideCircle,
} from './weaponTechniques';

const FIRST_BATCH: WeaponTechniqueKey[] = [
  'headshot', 'full-burst', 'finishing-shot', 'quick-swap', 'charge-slash', 'impact-shot', 'ground-shot', 'curse-kill', 'fast-scan',
];
const SECOND_BATCH: WeaponTechniqueKey[] = [
  'incendiary', 'frost-shot', 'meteor-drop', 'black-hole', 'meteor', 'gaze', 'step-shot', 'stay-gold',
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
  it('第1便の9つと第2便の8つ=17の技すべてが出る', () => {
    const impl = WEAPON_TECHNIQUE_KEYS.filter(k => WEAPON_TECHNIQUES[k].implemented).sort();
    expect(impl).toEqual([...FIRST_BATCH, ...SECOND_BATCH].sort());
    expect(impl.length).toBe(17);
  });
  it('体勢値の削りの数値は削りの台帳と同じ・1回の技で1回(待ちを見ない)', () => {
    expect(POSTURE_ATTACK_PCT['gun-tech-finishing']).toBe(WT_FINISHING_POSTURE_PCT);
    expect(POSTURE_ATTACK_PCT['gun-tech-blast']).toBe(WT_BLAST_POSTURE_PCT);
    expect(POSTURE_ATTACK_PCT['gun-tech-charge-slash']).toBe(WT_SLASH_POSTURE_PCT);
    expect(POSTURE_ATTACK_PCT['gun-tech-meteor']).toBe(WT_BLAST_POSTURE_PCT); // 流星も §5 #3 の線(1つごと5%)
    for (const k of ['gun-tech-blast', 'gun-tech-finishing', 'gun-tech-charge-slash', 'gun-tech-meteor'] as const) expect(POSTURE_ATTACK_NO_CD.has(k)).toBe(true);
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
    expect(gunTechUsable(p, 'handgun-t1')).toBe('step-shot'); // 第2便も出る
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
  it('技ごとの待ち: 溜め斬り・地面撃ちは1秒・衝撃弾・早替えは5秒・呪い殺すは3秒・他は10秒(社長指示2026-12-05)', () => {
    expect(gunTechCooldownMs('charge-slash')).toBe(1000);
    expect(gunTechNextReadyAt(5000, 'charge-slash')).toBe(6000);
    expect(gunTechCooldownMs('ground-shot')).toBe(1000);
    expect(gunTechNextReadyAt(5000, 'ground-shot')).toBe(6000);
    expect(gunTechCooldownMs('impact-shot')).toBe(5000);
    expect(gunTechNextReadyAt(5000, 'impact-shot')).toBe(10000);
    expect(gunTechCooldownMs('quick-swap')).toBe(5000);
    expect(gunTechNextReadyAt(5000, 'quick-swap')).toBe(10000);
    expect(gunTechCooldownMs('curse-kill')).toBe(3000);
    expect(gunTechNextReadyAt(5000, 'curse-kill')).toBe(8000);
    expect(WT_COOLDOWN_MS).toBe(10000);
    for (const k of WEAPON_TECHNIQUE_KEYS) if (k !== 'charge-slash' && k !== 'ground-shot' && k !== 'impact-shot' && k !== 'quick-swap' && k !== 'curse-kill') expect(gunTechCooldownMs(k)).toBe(WT_COOLDOWN_MS);
    expect(gunTechCooldownMs(null)).toBe(WT_COOLDOWN_MS);
  });
  it('待ち中に押し続けても溜めに入らずオート射撃を止めない・溜めの光も出ない/待ち明けで押すと止まる(社長指示2026-12-05)', () => {
    // 地面撃ちを出した直後(待ち1秒)に押した=待ち中
    const readyAt = { sg: gunTechNextReadyAt(5000, 'ground-shot') };
    const cdNow = gunTechCdReady(readyAt, 'sg', 5500);
    expect(cdNow).toBe(false);
    const cdPress = gunTechPress(ctx({ tech: 'ground-shot', cdReady: cdNow }), N0, { id: 'g1', key: 'shotgun-t1' }, 100, null);
    expect(cdPress).toBeNull();
    for (const dt of [0, WT_GLOW_DELAY_MS, WT_CHARGE_MS, WT_CHARGE_MS * 3]) {
      expect(gunTechHoldsFire(cdPress, N0 + dt)).toBe(false);
      expect(gunTechGlow(cdPress, N0 + dt).level).toBe(0);
      expect(gunTechStanceDepth(cdPress, null, N0 + dt)).toBe(0);
    }
    // 待ち明け(6000)で押す=溜めに入り、光が出た時からオート射撃を止める
    expect(gunTechCdReady(readyAt, 'sg', 6000)).toBe(true);
    const okPress = gunTechPress(ctx({ tech: 'ground-shot', cdReady: gunTechCdReady(readyAt, 'sg', 6000) }), N0, { id: 'g1', key: 'shotgun-t1' }, 100, null);
    expect(okPress).not.toBeNull();
    expect(gunTechHoldsFire(okPress, N0 + WT_GLOW_DELAY_MS)).toBe(true);
    expect(gunTechGlow(okPress, N0 + WT_GLOW_DELAY_MS + 1).level).toBeGreaterThan(0);
  });
  it('弾: 1発(全弾発射は呼び手が残り全部)・早替え/呪い殺す/高速スキャンは使わない', () => {
    expect(gunTechUsesAmmo('headshot')).toBe(true);
    expect(gunTechUsesAmmo('quick-swap')).toBe(false);
    expect(gunTechUsesAmmo('curse-kill')).toBe(false);
    expect(gunTechUsesAmmo('fast-scan')).toBe(false);
  });
});

describe('出せるか(§1・受け入れ2)', () => {
  it('待ち中・撃てない間・移動の入力・未解放では溜めない(弾倉0・装填中は溜められる)', () => {
    expect(canChargeGunTech(ctx())).toBe(true);
    expect(canChargeGunTech(ctx({ magazine: 0 }))).toBe(true);
    expect(canChargeGunTech(ctx({ reloading: true }))).toBe(true);
    expect(canChargeGunTech(ctx({ magazine: 0, reloading: true }))).toBe(true);
    expect(canChargeGunTech(ctx({ cdReady: false }))).toBe(false);
    expect(canChargeGunTech(ctx({ locked: true }))).toBe(false);
    expect(canChargeGunTech(ctx({ moveInput: true }))).toBe(false);
    expect(canChargeGunTech(ctx({ tech: null }))).toBe(false);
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
  it('装填が始まっても溜めは消えない・離した瞬間に装填中/弾倉0なら撃てない(弾を持たない銃は見ない)', () => {
    const c = press();
    const r = gunTechTick(c, N0 + 100, { ...tickCtx, reloading: true });
    expect(r.charge?.dead).toBe(false);
    expect(gunTechHoldsFire(r.charge, N0 + 300)).toBe(true);
    expect(gunTechReleaseBlocked({ noAmmoGun: false, reloading: true, magazine: 3 })).toBe(true);
    expect(gunTechReleaseBlocked({ noAmmoGun: false, reloading: false, magazine: 0 })).toBe(true);
    expect(gunTechReleaseBlocked({ noAmmoGun: false, reloading: false, magazine: 3 })).toBe(false);
    expect(gunTechReleaseBlocked({ noAmmoGun: true, reloading: false, magazine: 0 })).toBe(false);
  });
  it('被弾・持ち替え・撃てなくなった=消える(0.5秒以上なら何も出さない)', () => {
    const c = press();
    for (const bad of [{ health: 90 }, { activeGunId: 'g2' }, { locked: true }]) {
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
  it('衝撃弾・地面撃ち・呪い殺す(§5 #3): 雑魚だけ止める/浮かせる・強個体とボスは止めず体勢5%', () => {
    expect(gunTechBlastPlan('mob', true)).toEqual({ interrupt: true, lift: 'force', posturePct: 0 });
    expect(gunTechBlastPlan('mob', false)).toEqual({ interrupt: true, lift: 'none', posturePct: 0 });
    expect(gunTechBlastPlan('strong', true)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
    expect(gunTechBlastPlan('boss', true)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
    expect(gunTechBlastPlan('boss', false)).toEqual({ interrupt: false, lift: 'none', posturePct: 5 });
  });
});

describe('高速スキャン(溜めている間だけ拍が1.5倍・待ちなし)', () => {
  const N = 600;
  const scanPress = (): GunTechCharge => gunTechPress(ctx({ tech: 'fast-scan', magazine: 0, noAmmoGun: true }), N0, { id: 'g', key: 'handgun-t2-scan' }, 100, null)!;
  it('溜めていない=1倍(通常の拍の番号・位置)', () => {
    expect(scanBeatWithBoost(9_000, N, null)).toBe(15);
    expect(scanBeatWithBoost(9_000, N, SCAN_BOOST_IDLE)).toBe(15);
    expect(scanBeatPhaseWithBoost(300, N, SCAN_BOOST_IDLE)).toEqual({ phase: 0.5, beatMs: N });
    expect(scanBoostActive(SCAN_BOOST_IDLE)).toBe(false);
  });
  it('溜め中=加減速で寄せた後は1.5倍(拍の間隔 0.6→0.4秒)', () => {
    const c = scanBoostRetarget(SCAN_BOOST_IDLE, 10_000, N, true);
    expect(scanBoostActive(c)).toBe(true);
    expect(scanBoostLevel(c, 10_000)).toBe(0); // 急に跳ばない
    expect(scanBoostLevel(c, 10_000 + WT_FAST_SCAN_EASE_MS)).toBe(1);
    const t = 10_000 + WT_FAST_SCAN_EASE_MS + 1000;
    expect(scanBeatPhaseWithBoost(t, N, c).beatMs).toBeCloseTo(N / WT_FAST_SCAN_RATE);
    // 寄せ切った後の1秒で 1.5 倍の拍が進む
    expect(scanBeatCount(t + 1200, N, c) - scanBeatCount(t, N, c)).toBeCloseTo((1200 / N) * WT_FAST_SCAN_RATE);
  });
  it('切り替えの瞬間に拍の位置も速さも飛ばない(入り・抜け・抜けの途中で入り直し)', () => {
    let c: ScanBoostClock = SCAN_BOOST_IDLE;
    const seq = [[10_000, true], [10_100, false], [10_180, true], [12_000, false], [12_050, true], [13_000, false]] as const;
    for (const [g, on] of seq) {
      const before = scanBeatCount(g, N, c);
      const rateBefore = scanBeatPhaseWithBoost(g, N, c).beatMs;
      const next = scanBoostRetarget(c, g, N, on);
      expect(scanBeatCount(g, N, next)).toBeCloseTo(before, 9);
      expect(scanBeatPhaseWithBoost(g, N, next).beatMs).toBeCloseTo(rateBefore, 9);
      c = next;
    }
    // 抜けた後は寄せ切って1倍に戻る・番号は単調に増える
    expect(scanBeatPhaseWithBoost(13_000 + WT_FAST_SCAN_EASE_MS, N, c).beatMs).toBeCloseTo(N);
    let last = -1;
    for (let g = 9_000; g < 15_000; g += 7) { const b = scanBeatWithBoost(g, N, c); expect(b).toBeGreaterThanOrEqual(last); last = b; }
  });
  it('溜めの有無が変わらなければ同じ参照(毎フレーム作り直さない)', () => {
    const c = scanBoostRetarget(SCAN_BOOST_IDLE, 10_000, N, true);
    expect(scanBoostRetarget(c, 11_000, N, true)).toBe(c);
    expect(scanBoostRetarget(SCAN_BOOST_IDLE, 11_000, N, false)).toBe(SCAN_BOOST_IDLE);
  });
  it('溜め中の判定: 光が出てから・消えた溜め・別の技は入らない', () => {
    const c = scanPress();
    expect(fastScanCharging(c, N0 + WT_GLOW_DELAY_MS - 1)).toBe(false);
    expect(fastScanCharging(c, N0 + WT_GLOW_DELAY_MS)).toBe(true);
    expect(fastScanCharging(c, N0 + 5000)).toBe(true); // 溜まった後も押している間はずっと
    expect(fastScanCharging({ ...c, dead: true }, N0 + 300)).toBe(false);
    expect(fastScanCharging(null, N0 + 300)).toBe(false);
    expect(fastScanCharging(press(), N0 + 300)).toBe(false);
  });
  it('溜め中もスキャンは止まらない・離しは今まで通り・待ちを使わない', () => {
    const c = scanPress();
    expect(gunTechHoldsFire(c, N0 + 300)).toBe(false);
    expect(gunTechReleaseKind(c, N0 + WT_CHARGE_MS + 100)).toBe('normal');
    expect(gunTechReleaseKind({ ...c, dead: true }, N0 + WT_CHARGE_MS + 100)).toBe('normal');
    expect(gunTechNoCooldown('fast-scan')).toBe(true);
    expect(gunTechNoCooldown('headshot')).toBe(false);
    expect(gunTechNoCooldown(null)).toBe(false);
  });
});

describe('溜め斬りの踏み込み', () => {
  it('向いている方へ120pxを320msで(速さは元の60px/160msと同じ)・加速→減速(正弦の1山)で進む', async () => {
    const { gunTechSlashStepPatch, WT_SLASH_STEP_PX, WT_SLASH_STEP_MS } = await import('./weaponTechniques');
    const { brawlerStepFactor } = await import('./brawler');
    const pt = gunTechSlashStepPatch({ x: 0, y: -2 }, N0);
    expect(pt.lungeShape).toBe('step');
    expect(pt.lungeUntil - N0).toBe(WT_SLASH_STEP_MS);
    expect(pt.lungeVx).toBeCloseTo(0, 6);
    expect(pt.lungeVy).toBeLessThan(0);
    expect(WT_SLASH_STEP_PX).toBe(120);
    expect(WT_SLASH_STEP_MS).toBe(320);
    expect(WT_SLASH_STEP_PX / WT_SLASH_STEP_MS).toBeCloseTo(60 / 160, 9); // 速さはそのまま
    // movePlayer と同じ形で積分すると 120px 進む(出だしと終わりは速さ0)。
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

describe('第2便の技の形(§2 第2便)', () => {
  it('加減速の形: 出だしと終わりは速さ0・積むと1', () => {
    expect(bellSpeed(0)).toBe(0);
    expect(bellSpeed(1)).toBe(0);
    let acc = 0;
    const n = 2000;
    for (let i = 0; i < n; i++) acc += bellSpeed((i + 0.5) / n) / n;
    expect(acc).toBeCloseTo(1, 4);
    expect(bellProgress(0.5)).toBeCloseTo(0.5);
    expect(bellProgress(1)).toBe(1);
  });
  it('焼夷弾・凍結弾: 敵の足元へ・居なければ前方200px・放物線は両端で高さ0', () => {
    expect(lobTarget({ x: 0, y: 0 }, { x: 50, y: 60 }, { x: 1, y: 0 })).toEqual({ x: 50, y: 60 });
    expect(lobTarget({ x: 10, y: 10 }, null, { x: 0, y: -3 })).toEqual({ x: 10, y: 10 - WT_LOB_FORWARD_PX });
    expect(lobTarget({ x: 0, y: 0 }, null, null)).toEqual({ x: WT_LOB_FORWARD_PX, y: 0 });
    expect(lobPoint(0, 0, 100, 0, 0, 90).h).toBe(0);
    expect(lobPoint(0, 0, 100, 0, 1, 90)).toEqual({ x: 100, y: 0, h: 0 });
    expect(lobPoint(0, 0, 100, 0, 0.5, 90).h).toBeCloseTo(90);
  });
  it('流星: 12発・半径220の輪に等間隔・向いている方から', () => {
    const pts = meteorRingPoints(100, 100, { x: 0, y: 1 });
    expect(pts.length).toBe(WT_METEOR_COUNT);
    for (const q of pts) expect(Math.hypot(q.x - 100, q.y - 100)).toBeCloseTo(WT_METEOR_RING_PX);
    expect(pts[0].x).toBeCloseTo(100);
    expect(pts[0].y).toBeCloseTo(100 + WT_METEOR_RING_PX);
    for (let i = 1; i < pts.length; i++) expect(pts[i].a - pts[i - 1].a).toBeCloseTo((Math.PI * 2) / WT_METEOR_COUNT);
  });
  it('ステップ撃ち: 敵を中心に時計回り(画面の向き)に弧の長さ160・動く距離は200px以下・出だしと終わりは止まっている', () => {
    const plan = stepShotPlan({ x: 200, y: 100 }, { x: 100, y: 100 }, { x: -1, y: 0 });
    expect(plan.kind).toBe('arc');
    if (plan.kind !== 'arc') return;
    expect(plan.r * plan.dTheta).toBeCloseTo(WT_STEP_ARC_PX);
    // 右(角度0)から時計回り=画面の下(y が増える)へ回る
    const mid = stepShotOffset(plan, 0.5);
    expect(mid.y).toBeGreaterThan(100);
    const end = stepShotOffset(plan, 1);
    expect(Math.hypot(end.x - 200, end.y - 100)).toBeLessThanOrEqual(200);
    expect(Math.hypot(end.x - 100, end.y - 100)).toBeCloseTo(100); // 半径は保つ
    const v0 = stepShotVelocity(plan, 0, WT_STEP_MS), v1 = stepShotVelocity(plan, 1, WT_STEP_MS);
    expect(Math.hypot(v0.vx, v0.vy)).toBe(0);
    expect(Math.hypot(v1.vx, v1.vy)).toBe(0);
    // 速さを gameTime で積むと弧の終点に着く(移動の経路が積む形と同じ)
    let x = 200, y = 100;
    const n = 4000, dt = WT_STEP_MS / 1000 / n;
    for (let i = 0; i < n; i++) { const v = stepShotVelocity(plan, (i + 0.5) / n, WT_STEP_MS); x += v.vx * dt; y += v.vy * dt; }
    expect(x).toBeCloseTo(end.x, 0);
    expect(y).toBeCloseTo(end.y, 0);
  });
  it('ステップ撃ち: 敵が居ない時は向いている方の右(時計回り)へ160px まっすぐ', () => {
    const plan = stepShotPlan({ x: 0, y: 0 }, null, { x: 1, y: 0 });
    expect(plan.kind).toBe('line');
    if (plan.kind === 'line') { expect(Math.abs(plan.dirX)).toBe(0); expect(plan.dirY).toBe(1); expect(plan.dist).toBe(WT_STEP_ARC_PX); }
    const end = stepShotOffset(plan, 1);
    expect(Math.hypot(end.x, end.y)).toBeCloseTo(WT_STEP_ARC_PX);
    expect(WT_STEP_ARC_PX).toBeLessThanOrEqual(200);
  });
  it('STAY GOLD: 向いている方の逆へ200px(200px以下)・加減速・宙0.3秒の間に40msごとの8連射・1回転', () => {
    const dir = stayGoldDir({ x: 1, y: 0 });
    expect(dir.x).toBe(-1);
    expect(Math.abs(dir.y)).toBe(0);
    let x = 0;
    const n = 4000, dt = WT_STAY_GOLD_AIR_MS / 1000 / n;
    for (let i = 0; i < n; i++) x += stayGoldVelocity(dir, (i + 0.5) / n).vx * dt;
    expect(x).toBeCloseTo(-WT_STAY_GOLD_DIST_PX, 0);
    expect(WT_STAY_GOLD_DIST_PX).toBeLessThanOrEqual(200);
    expect(Math.abs(stayGoldVelocity(dir, 0).vx)).toBe(0);
    expect(WT_STAY_GOLD_AIR_MS).toBe(300);
    expect(stayGoldShotTimes()).toEqual([0, 40, 80, 120, 160, 200, 240, 280]);
    expect(stayGoldShotTimes()).toHaveLength(8);
    expect(stayGoldPose(0).h).toBe(0);
    expect(Math.abs(stayGoldPose(0).spin)).toBe(0);
    expect(stayGoldPose(1).spin).toBeCloseTo(-Math.PI * 2);
    expect(stayGoldPose(0.5).h).toBeCloseTo(WT_STAY_GOLD_PEAK_PX);
    expect(WT_STAY_GOLD_PEAK_PX).toBe(75);
  });
  it('凝視: 太さ・届く距離×2・威力×1.5', () => {
    expect(gazeBeamParams(7, 400, 20)).toEqual({ halfWidth: 14, range: 800, pulseDamage: 30 });
  });
  it('円の中(冷気・ブラックホールの判定と絵が同じ式)', () => {
    expect(insideCircle(0, 0, 90, 90, 0)).toBe(true);
    expect(insideCircle(0, 0, 90, 91, 0)).toBe(false);
  });
  it('STAY GOLD の着弾・凍結弾の冷気(plain): 区分によらず止めない・浮かせない・体勢値を削らない', () => {
    for (const cls of ['mob', 'strong', 'boss'] as const) expect(gunTechBlastPlan(cls, true, 'plain')).toEqual({ interrupt: false, lift: 'none', posturePct: 0 });
  });
});

describe('流星の落ちる時刻の遅れ(meteorLandDelayMs)', () => {
  it('0〜100ms 未満・時計回り(並び順)に遅くなる・同じシードなら同じ値', () => {
    for (const seed of [0, 1, 7, 12345]) {
      let prev = -1;
      for (let i = 0; i < 12; i++) {
        const d = meteorLandDelayMs(i, 12, seed);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThan(METEOR_LAND_STAGGER_MS);
        expect(d).toBeGreaterThanOrEqual(prev);
        expect(meteorLandDelayMs(i, 12, seed)).toBe(d);
        prev = d;
      }
    }
  });
});

describe('ステップ撃ちの側転とスロー(絵とスローだけ)', () => {
  it('側転の姿: 角度は 0→2π(加速→減速)・高さは 0→頂点→0・頂点は30〜45px', () => {
    expect(stepShotPose(0).spin).toBe(0);
    expect(stepShotPose(1).spin).toBeCloseTo(Math.PI * 2);
    expect(stepShotPose(0.5).spin).toBeCloseTo(Math.PI);
    expect(stepShotPose(0.1).spin).toBeLessThan(Math.PI * 2 * 0.1); // 出始めはゆっくり
    expect(stepShotPose(0).h).toBe(0);
    expect(stepShotPose(1).h).toBe(0);
    expect(stepShotPose(0.5).h).toBeCloseTo(WT_STEP_PEAK_PX);
    expect(WT_STEP_PEAK_PX).toBeGreaterThanOrEqual(30);
    expect(WT_STEP_PEAK_PX).toBeLessThanOrEqual(45);
    expect(stepShotPose(1, -1).spin).toBeCloseTo(-Math.PI * 2);
  });
  it('回る向き=横の進み(右へ=時計回り+1/左へ=-1)', () => {
    // 敵の下に居る→時計回りに回り込む=左へ進む
    expect(stepShotRollSign(stepShotPlan({ x: 0, y: 100 }, { x: 0, y: 0 }, null))).toBe(-1);
    // 敵の上に居る→右へ進む
    expect(stepShotRollSign(stepShotPlan({ x: 0, y: -100 }, { x: 0, y: 0 }, null))).toBe(1);
    // 敵なし・上向き→右へまっすぐ
    expect(stepShotRollSign(stepShotPlan({ x: 0, y: 0 }, null, { x: 0, y: -1 }))).toBe(1);
  });
  it('スロー: 0.35倍で始まり、回り込みの前半(gameTime)のうちに等速へ戻る', () => {
    const sl = stepShotSlow();
    expect(sl.scale).toBe(WT_STEP_SLOW_SCALE);
    expect(sl.holdMs).toBeLessThan(sl.durationMs);
    let gt = 0;
    for (let t = 0; t < sl.durationMs; t += 0.25) gt += 0.25 * computeTimeSlowScale(t, 0, sl.durationMs, sl.scale, sl.holdMs);
    expect(gt).toBeLessThanOrEqual(WT_STEP_MS / 2 + 1);
    expect(gt).toBeGreaterThan(WT_STEP_MS / 2 - 8);
  });
});
