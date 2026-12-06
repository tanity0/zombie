// 武器の技(熟練度10)の純関数(research/WEAPON_TECHNIQUES.md §1・§1b・§2・§5)。台帳は src/data/weaponTechniques.ts。
//
// ★ここには store も weaponUtils も import しない(純関数・循環 import 回避)。player は型だけ受ける。
// ★時計: 溜め(押してからの長さ)は実時間(Date.now・抉り打ちと同じ)。再使用の10秒・技の中の時間は gameTime。
// ★入力(タッチ・PC・パッド)は同じ関数を通る=PC とタッチで同じ結果(テストで固定)。
import {
  WEAPON_TECHNIQUES, WEAPON_TECHNIQUE_TABLE, WEAPON_TECHNIQUE_UNLOCK_LEVEL, WT_CHARGE_MS, WT_GLOW_DELAY_MS, WT_CHARGE_MAX_HOLD_MS, WT_COOLDOWN_MS, WT_COOLDOWN_MS_BY_TECH,
  WT_PC_AIM_MOVE_PX, WT_HEADSHOT_STAGE_MS, WT_HEADSHOT_STAGE_MULT, WT_BURST_HALF_ANGLE_DEG, WT_NO_AMMO_TECHNIQUES,
  WT_FAST_SCAN_RATE, WT_FAST_SCAN_EASE_MS, WT_NO_COOLDOWN_TECHNIQUES, WT_BLAST_POSTURE_PCT, WT_LOB_FORWARD_PX, WT_METEOR_COUNT, WT_METEOR_RING_PX, WT_STEP_ARC_PX,
  WT_STEP_MS, WT_STEP_PEAK_PX, WT_STEP_SLOW_SCALE, WT_STAY_GOLD_DIST_PX, WT_STAY_GOLD_AIR_MS, WT_STAY_GOLD_SHOT_MS, WT_STAY_GOLD_PEAK_PX, WT_GAZE_WIDTH_MULT, WT_GAZE_RANGE_MULT,
  WT_GAZE_DAMAGE_MULT, WT_CURSE_FLING_PX, WT_CURSE_FLING_MS, type WeaponTechniqueKey,
} from '../data/weaponTechniques';
import type { Player } from '../types/game';
import { BRAWLER_GOUGE_STANCE_EASE_MS, brawlerStepSpeed } from './brawler';

type WithTechs = Pick<Player, 'weaponTechniques'>;

// ── 解放(§1) ───────────────────────────────────────────────────────────────

/** その銃の熟練度の段階で技が解放されているか(10以上)。台帳に無い銃は null。 */
export const unlockedWeaponTechnique = (gunKey: string, level: number): WeaponTechniqueKey | null => {
  const t = WEAPON_TECHNIQUE_TABLE[gunKey];
  if (!t || !Number.isFinite(level) || level < WEAPON_TECHNIQUE_UNLOCK_LEVEL) return null;
  return t;
};

/** 出撃開始(resetGame)で焼く表(銃キー→技キー)。解放が無い銃は載せない。 */
export const weaponTechniquesForRun = (levels: Partial<Record<string, number>>): Record<string, WeaponTechniqueKey> => {
  const out: Record<string, WeaponTechniqueKey> = {};
  for (const k of Object.keys(WEAPON_TECHNIQUE_TABLE)) {
    const t = unlockedWeaponTechnique(k, levels[k] ?? 1);
    if (t) out[k] = t;
  }
  return out;
};

/** DEV の ?wskill=all: 台帳の銃の技を全部解放した表。 */
export const weaponTechniquesAllUnlocked = (gunKeys: readonly (string | undefined)[]): Record<string, WeaponTechniqueKey> => {
  const out: Record<string, WeaponTechniqueKey> = {};
  for (const k of gunKeys) if (k && WEAPON_TECHNIQUE_TABLE[k]) out[k] = WEAPON_TECHNIQUE_TABLE[k];
  return out;
};

/** その銃に解放されている技(未解放・台帳に無い銃は null)。まだ出ない技も返す(出るかは gunTechUsable)。 */
export const weaponTechniqueOf = (p: WithTechs | undefined, gunKey: string | undefined | null): WeaponTechniqueKey | null =>
  (p && typeof gunKey === 'string' ? p.weaponTechniques?.[gunKey] ?? null : null);

/** その銃で、いま出せる種類の技(解放済み かつ 第1便で出る技)。出ない時は null。 */
export const gunTechUsable = (p: WithTechs | undefined, gunKey: string | undefined | null): WeaponTechniqueKey | null => {
  const t = weaponTechniqueOf(p, gunKey);
  return t && WEAPON_TECHNIQUES[t].implemented ? t : null;
};

// ── 再使用までの待ち(§1・銃ごと10秒・gameTime) ───────────────────────────

/** 溜まっているか(待ちが明けている)。出撃開始は記録が無い=溜まっている。 */
export const gunTechCdReady = (readyAt: Partial<Record<string, number>> | undefined, gunKey: string, gameTime: number): boolean =>
  gameTime >= (readyAt?.[gunKey] ?? -Infinity);
/** 再使用の待ちを使わない技か(高速スキャン)。HUD の枠は常に溜まった表示のまま。 */
export const gunTechNoCooldown = (t: WeaponTechniqueKey | null | undefined): boolean => !!t && WT_NO_COOLDOWN_TECHNIQUES.includes(t);
/** 技ごとの再使用までの待ち(ms・gameTime)。溜め斬りだけ1秒(社長指示2026-12-05)・他は10秒。 */
export const gunTechCooldownMs = (t: WeaponTechniqueKey | null | undefined): number => (t ? WT_COOLDOWN_MS_BY_TECH[t] : undefined) ?? WT_COOLDOWN_MS;
/** 技を出した時に書く、次に溜まる時刻。tech を省くと既定の10秒。 */
export const gunTechNextReadyAt = (gameTime: number, tech?: WeaponTechniqueKey | null): number => gameTime + gunTechCooldownMs(tech);
/** 弾倉を使うか(呪い殺す・高速スキャン・早替えは使わない)。 */
export const gunTechUsesAmmo = (t: WeaponTechniqueKey): boolean => !WT_NO_AMMO_TECHNIQUES.includes(t);

// ── 出せるか(§1「出せない時」・§1b・§5) ─────────────────────────────────

export interface GunTechChargeCtx {
  /** 構えている銃のいまの技(gunTechUsable の返り)。 */
  tech: WeaponTechniqueKey | null;
  /** 再使用の待ちが明けているか。 */
  cdReady: boolean;
  /** 構えている銃の弾倉。 */
  magazine: number;
  /** 弾を持たない銃(呪銃・スキャンセンサー=noAmmo)。 */
  noAmmoGun: boolean;
  /** 構えている銃が装填中。 */
  reloading: boolean;
  /** 銃を撃てない間(gunLocked:死亡・刀/格闘・シーカー・掴まれ・紫・被弾の復帰・スケボー・装備を外している)。 */
  locked: boolean;
  /** 移動の入力がある(タッチの指が遊びの外・PC の移動キー・パッドのスティック)。 */
  moveInput: boolean;
  /** 呪い殺す: 回っている弾の数(0なら出せない)。 */
  orbitBullets?: number;
}

/**
 * 押した瞬間に溜めを始めてよいか。false なら溜めの光は出さない(押しても今まで通り)。
 * 装填中・弾倉0でも溜めには入れる(社長指示2026-12-04「全部リロード中も溜めれるようにして、発動しないだけ」)。
 * 撃てるかは離した瞬間に gunTechReleaseBlocked で見る。
 */
export const canChargeGunTech = (c: GunTechChargeCtx): boolean => {
  if (!c.tech || !c.cdReady || c.locked || c.moveInput) return false;
  if (c.tech === 'curse-kill' && !((c.orbitBullets ?? 0) > 0)) return false;
  return true;
};

// ── 溜め(押す・毎フレーム・離す) ────────────────────────────────────────

/** 溜めの状態(押している間だけ)。null=溜めていない(離せば今まで通り)。 */
export interface GunTechCharge {
  /** 押した時刻(実時間・Date.now)。 */
  pressAt: number;
  gunId: string;
  gunKey: string;
  tech: WeaponTechniqueKey;
  /** 押した時の体力(被弾の検出)。 */
  health: number;
  /** PC: 押した時のカーソル(画面の座標)。null=カーソルを見ない(タッチ・パッド・キー)。 */
  aim: { x: number; y: number } | null;
  /** 溜めの途中で被弾・持ち替え・撃てなくなった・装填が始まった=消えた(離しは0.5秒以上なら何も出さない)。 */
  dead: boolean;
  /** 溜まった瞬間(実時間)。 */
  readyAt?: number;
}

export const gunTechPress = (
  ctx: GunTechChargeCtx, now: number, gun: { id: string; key: string }, health: number, aim: { x: number; y: number } | null,
): GunTechCharge | null =>
  canChargeGunTech(ctx) && ctx.tech ? { pressAt: now, gunId: gun.id, gunKey: gun.key, tech: ctx.tech, health, aim, dead: false } : null;

/** PC: カーソルを狙いの分だけ動かしたか(24px 以上)。 */
export const gunTechAimMoved = (from: { x: number; y: number } | null, to: { x: number; y: number } | null | undefined): boolean =>
  !!from && !!to && Math.hypot(to.x - from.x, to.y - from.y) >= WT_PC_AIM_MOVE_PX;

export interface GunTechTickCtx {
  moveInput: boolean;
  /** PC のいまのカーソル(画面の座標)。 */
  aim?: { x: number; y: number } | null;
  /** 構えている銃の id。 */
  activeGunId: string | undefined;
  health: number;
  locked: boolean;
  reloading: boolean;
}

/**
 * 毎フレーム。ready=この瞬間に溜まった(合図を出す)。
 *  - 動いた(移動の入力・PC はカーソルを 24px 以上)= 溜めは消える(null=離せば今まで通り)。
 *  - 被弾・持ち替え・撃てなくなった = 溜めは消える(dead・再使用は使わない)。装填が始まっても消えない(撃てるかは離した瞬間に見る)。
 */
export const gunTechTick = (c: GunTechCharge | null, now: number, t: GunTechTickCtx): { charge: GunTechCharge | null; ready: boolean } => {
  if (!c) return { charge: null, ready: false };
  if (t.moveInput || gunTechAimMoved(c.aim, t.aim)) return { charge: null, ready: false };
  // 安全弁: 押してから WT_CHARGE_MAX_HOLD_MS を過ぎた溜めは消える(離しの知らせが届かなくてもオート射撃が必ず戻る)。
  // 高速スキャンはオート射撃を止めない(押している間だけ速い)ので消さない。
  if (gunTechChargeExpired(c, now)) return { charge: null, ready: false };
  if (c.dead) return { charge: c, ready: false };
  // 装填が始まっても溜めは消えない(社長指示2026-12-04: 装填中も溜められる・離した瞬間に撃てなければ出ないだけ)。
  if (t.activeGunId !== c.gunId || t.health < c.health || t.locked) return { charge: { ...c, dead: true }, ready: false };
  if (c.readyAt === undefined && now - c.pressAt >= WT_CHARGE_MS) return { charge: { ...c, readyAt: now }, ready: true };
  return { charge: c, ready: false };
};

/**
 * 離した時に何を出すか。
 *  - 'tech'   = 技を出す(動かず0.5秒以上押した)。
 *  - 'none'   = 何も出さない(溜めの途中で消えた押下を0.5秒以上押していた)。
 *  - 'normal' = 今まで通り(0.5秒未満・溜めていない・動いた)。
 * 高速スキャンは溜めている間だけ効く技なので、離しは常に今まで通り(技として何も出さない・社長指示2026-12-05)。
 */
export type GunTechRelease = 'tech' | 'none' | 'normal';
export const gunTechReleaseKind = (c: GunTechCharge | null, now: number): GunTechRelease => {
  if (!c || c.tech === 'fast-scan') return 'normal';
  const held = now - c.pressAt;
  if (held < WT_CHARGE_MS) return 'normal';
  return c.dead ? 'none' : 'tech';
};

/**
 * 離した瞬間に技を撃てない(装填中・弾倉0)か。true なら技は出さず、待ちも弾も使わず、普通の離しとして扱う(社長指示2026-12-04)。
 * 弾を持たない銃(呪銃・スキャンセンサー=noAmmo)は弾倉・装填を見ない(今のまま)。
 */
export const gunTechReleaseBlocked = (c: Pick<GunTechChargeCtx, 'noAmmoGun' | 'reloading' | 'magazine'>): boolean =>
  !c.noAmmoGun && (c.reloading || !(c.magazine > 0));

/**
 * 溜め中(光と構えが出ている間)=オート射撃を止める。0.15秒未満の押下(タップ)では止めない。
 * 高速スキャンは溜めている間もスキャンを撃ち続ける(止めない・社長指示2026-12-05)。
 */
export const gunTechHoldsFire = (c: GunTechCharge | null, now: number): boolean =>
  !!c && !c.dead && c.tech !== 'fast-scan' && now - c.pressAt >= WT_GLOW_DELAY_MS && !gunTechChargeExpired(c, now);

/**
 * 溜めが安全弁の上限(WT_CHARGE_MAX_HOLD_MS)を過ぎたか。過ぎた溜めはオート射撃を止めない(毎フレームの gunTechTick が消す)。
 * 高速スキャンは止めない技なので対象外。
 */
export const gunTechChargeExpired = (c: GunTechCharge | null, now: number): boolean =>
  !!c && c.tech !== 'fast-scan' && now - c.pressAt >= WT_CHARGE_MAX_HOLD_MS;

/** 高速スキャンを溜めている間か(光と構えが出ている間=0.15秒から・消えた溜めは入らない)。この間だけ拍が速い。 */
export const fastScanCharging = (c: GunTechCharge | null, now: number): boolean =>
  !!c && !c.dead && c.tech === 'fast-scan' && now - c.pressAt >= WT_GLOW_DELAY_MS;

/**
 * 溜めの光の強さ(0..1・絵だけ)。0.15秒までは0。そこから溜まるまで加減速つきで育ち、溜まった後は脈打つ(1以上)。
 * 消えた溜め・溜めていない時は 0。
 */
export const gunTechGlow = (c: GunTechCharge | null, now: number): { level: number; ready: boolean } => {
  if (!c || c.dead) return { level: 0, ready: false };
  const el = now - c.pressAt;
  if (el <= WT_GLOW_DELAY_MS) return { level: 0, ready: false };
  if (el < WT_CHARGE_MS) {
    const u = (el - WT_GLOW_DELAY_MS) / (WT_CHARGE_MS - WT_GLOW_DELAY_MS);
    return { level: u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u), ready: false };
  }
  return { level: 1 + 0.15 * (0.5 + 0.5 * Math.sin((el - WT_CHARGE_MS) / 90)), ready: true };
};

// ── 各技の数値 ────────────────────────────────────────────────────────────

/** ヘッドショットの段階(0=まだ・1〜3)。heldMs=押してからの長さ。 */
export const headshotStage = (heldMs: number): number => {
  let s = 0;
  for (let i = 0; i < WT_HEADSHOT_STAGE_MS.length; i++) if (heldMs >= WT_HEADSHOT_STAGE_MS[i]) s = i + 1;
  return s;
};
/** 段階の倍率(段階0は1)。 */
export const headshotMult = (stage: number): number =>
  stage <= 0 ? 1 : WT_HEADSHOT_STAGE_MULT[Math.min(WT_HEADSHOT_STAGE_MULT.length, stage) - 1];
/** 段階のメーター(絵だけ): いまの段階と、次の段階までの進み(0..1・最終段は1)。 */
export const headshotMeter = (heldMs: number): { stage: number; frac: number } => {
  const s = headshotStage(heldMs);
  if (s >= WT_HEADSHOT_STAGE_MS.length) return { stage: s, frac: 1 };
  const from = s === 0 ? 0 : WT_HEADSHOT_STAGE_MS[s - 1];
  const to = WT_HEADSHOT_STAGE_MS[s];
  return { stage: s, frac: Math.max(0, Math.min(1, (heldMs - from) / (to - from))) };
};

/** 全弾発射: n 発の扇の角度(ラジアン・中心からのずれ)。端から端へ順に掃く。1発なら中心。 */
export const burstFanOffsets = (n: number): number[] => {
  if (!(n > 0)) return [];
  if (n === 1) return [0];
  const h = (WT_BURST_HALF_ANGLE_DEG * Math.PI) / 180;
  return Array.from({ length: n }, (_, i) => -h + (2 * h * i) / (n - 1));
};

/** 向き (x,y) を rad 回す。 */
export const rotateDir = (d: { x: number; y: number }, rad: number): { x: number; y: number } => {
  const c = Math.cos(rad), s = Math.sin(rad);
  return { x: d.x * c - d.y * s, y: d.x * s + d.y * c };
};

// ── 高速スキャンの拍の時計(溜めている間だけ速い・速さは加減速で寄せる・拍の位置は飛ばない) ──

/**
 * 拍の時計。拍の進み = 通常の進み(gameTime ÷ 拍の間隔)+ 速くなった分の余り。
 *  - extraBeats = 前の区間までに、通常より余分に進んだ拍の数。
 *  - 区間: segAt(gameTime)から速さの寄せ from → to(0=通常・1=1.5倍)へ WT_FAST_SCAN_EASE_MS で加減速して寄せ、その後は to のまま。
 * 溜めの有無が変わった時だけ区間を切り替える(scanBoostRetarget)。拍の進みは連続・速さも連続=拍が急に跳ばない。
 */
export interface ScanBoostClock { extraBeats: number; segAt: number; from: number; to: number }
/** 溜めていない(ランの頭)。 */
export const SCAN_BOOST_IDLE: ScanBoostClock = { extraBeats: 0, segAt: 0, from: 0, to: 0 };

const smooth01 = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** smooth01 を 0..v で積んだ量(v は 0..1)。 */
const smoothInt01 = (v: number): number => v * v * v - (v * v * v * v) / 2;

/** いまの速さの寄せ(0..1)。 */
export const scanBoostLevel = (clock: ScanBoostClock | null, gameTime: number): number => {
  if (!clock) return 0;
  return clock.from + (clock.to - clock.from) * smooth01((gameTime - clock.segAt) / WT_FAST_SCAN_EASE_MS);
};

/** 区間の頭から gameTime までに、通常より余分に進んだ拍の数。 */
const segExtraBeats = (clock: ScanBoostClock, gameTime: number, normalBeatMs: number): number => {
  const t = Math.max(0, gameTime - clock.segAt);
  const v = Math.min(1, t / WT_FAST_SCAN_EASE_MS);
  const levelMs = WT_FAST_SCAN_EASE_MS * (clock.from * v + (clock.to - clock.from) * smoothInt01(v)) + clock.to * Math.max(0, t - WT_FAST_SCAN_EASE_MS);
  return ((WT_FAST_SCAN_RATE - 1) * levelMs) / normalBeatMs;
};

/** 拍の進み(小数つき)。null=通常の拍だけ。 */
export const scanBeatCount = (gameTime: number, normalBeatMs: number, clock: ScanBoostClock | null): number => {
  const g = Math.max(0, gameTime);
  return g / normalBeatMs + (clock ? clock.extraBeats + segExtraBeats(clock, g, normalBeatMs) : 0);
};

/** 拍の番号(newGunsTick が番号の変わり目でスキャンを撃つ)。溜めている間は速く進むが、番号は飛ばない。 */
export const scanBeatWithBoost = (gameTime: number, normalBeatMs: number, clock: ScanBoostClock | null): number =>
  Math.floor(scanBeatCount(gameTime, normalBeatMs, clock));

/** 拍の中の位置(0..1)と、いまの拍の長さ(ms)。HUD の目盛り・足元の拍の絵が読む。 */
export const scanBeatPhaseWithBoost = (
  gameTime: number, normalBeatMs: number, clock: ScanBoostClock | null,
): { phase: number; beatMs: number } => {
  const b = scanBeatCount(gameTime, normalBeatMs, clock);
  const rate = 1 + (WT_FAST_SCAN_RATE - 1) * scanBoostLevel(clock, Math.max(0, gameTime));
  return { phase: b - Math.floor(b), beatMs: normalBeatMs / rate };
};

/** 溜めの有無で区間を切り替える(拍の進みと速さは途切れない)。変わらなければ同じ参照を返す。 */
export const scanBoostRetarget = (clock: ScanBoostClock, gameTime: number, normalBeatMs: number, charging: boolean): ScanBoostClock => {
  const to = charging ? 1 : 0;
  if (clock.to === to) return clock;
  const g = Math.max(0, gameTime);
  return { extraBeats: clock.extraBeats + segExtraBeats(clock, g, normalBeatMs), segAt: g, from: scanBoostLevel(clock, g), to };
};

/** 速くしている(溜めている)間か(HUD の目盛りを明るくする)。 */
export const scanBoostActive = (clock: ScanBoostClock | null): boolean => !!clock && clock.to > 0;

/**
 * 衝撃弾・地面撃ち・呪い殺す の当たりの扱い(§5 #3)。
 *  - 雑魚: 技を止める(取り消さない技=COUNTER_UNINTERRUPTIBLE_PHASES は呼び手が守る)。lift=浮かせる(被弾反撃と同じ強制の浮き)。押し返しはそのまま。
 *  - 強個体・ボス: 技は止めない・浮かせない(技を出していなくても浮かない=設計チャット裁定)。体勢値を1発5%。押し返しは区分の耐性に任せる。
 */
export interface GunTechBlastPlan {
  interrupt: boolean;
  lift: 'force' | 'none';
  posturePct: number;
}
/**
 * mode='plain'(第2便の STAY GOLD の着弾・凍結弾の冷気の刻み): ダメージだけ。区分によらず技を止めず・浮かせず・体勢値も削らない
 * (§5 #3 の線は衝撃弾・地面撃ち・流星・呪い殺す だけに引く)。
 */
export const gunTechBlastPlan = (cls: 'mob' | 'strong' | 'boss', wantLift: boolean, mode: 'tech' | 'plain' = 'tech'): GunTechBlastPlan =>
  mode === 'plain' ? { interrupt: false, lift: 'none', posturePct: 0 }
  : cls === 'mob'
    ? { interrupt: true, lift: wantLift ? 'force' : 'none', posturePct: 0 }
    : { interrupt: false, lift: 'none', posturePct: WT_BLAST_POSTURE_PCT };

// ── 溜めの構え(絵だけ・§1「0.15秒で溜めの光と構え」) ─────────────────────

const easeInOutT = (x: number): number => (x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x));
/**
 * 溜めの構えの深さ(0..1)。抉り打ちの brawlerGougeChargeSink と同じ式: 押してから 0.15 秒を超えたら加減速つきで構えに入り、
 * 溜めが消えた・離した時は、その時の深さから加減速つきで戻す(end=消えた時刻と深さ)。now=実時間。
 */
export const gunTechStanceDepth = (c: GunTechCharge | null, end: { at: number; sink: number } | null, now: number): number => {
  if (c && !c.dead) {
    const el = now - c.pressAt - WT_GLOW_DELAY_MS;
    return el <= 0 ? 0 : easeInOutT(Math.min(1, el / BRAWLER_GOUGE_STANCE_EASE_MS));
  }
  if (end && end.sink > 0) {
    // 戻りは入りの 55% の長さで、8% だけ行き過ぎてから落ち着く(負の深さ=構えの反対へ少し浮く・絵だけ)。
    const q = (now - end.at) / (BRAWLER_GOUGE_STANCE_EASE_MS * WT_STANCE_RETURN_FRAC);
    if (q >= 0 && q < 1) return end.sink * (1 - stanceReturnT(q));
  }
  return 0;
};
/** 構えの戻りの長さ(入りに対する割合)。 */
export const WT_STANCE_RETURN_FRAC = 0.55;
/** 構えの戻りの行き過ぎ(深さに対する割合)。 */
export const WT_STANCE_RETURN_OVERSHOOT = 0.08;
/** 戻りの進み(0→1+行き過ぎ→1)。前の 70% で加減速しながら 1+行き過ぎへ、残りで 1 へ落ち着く。 */
const stanceReturnT = (q: number): number => {
  const o = WT_STANCE_RETURN_OVERSHOOT;
  if (q < 0.7) return (1 + o) * easeInOutT(q / 0.7);
  return 1 + o * (1 - easeInOutT((q - 0.7) / 0.3));
};

// ── 溜め斬りの踏み込み(社長裁定) ─────────────────────────────────────────

/** 溜め斬りの踏み込みの距離(px)と長さ(ms)。 */
export const WT_SLASH_STEP_PX = 120; // 社長指示2026-12-05「踏み込みさらに倍に。早さはそのまま」(60→120・時間も倍=同じ速さ)
export const WT_SLASH_STEP_MS = 320;
/**
 * 溜め斬りの踏み込みの器(プレイヤーの踏み込みの欄へ載せる)。向いている方へ WT_SLASH_STEP_PX を WT_SLASH_STEP_MS で、加速→減速(格闘のステップと同じ正弦の1山='step')。
 * 動かすのは移動の経路(movePlayer=壁・木の刻み解決と行ける帯の clamp を通る)。向きが無い時は右。now=実時間。
 */
export const gunTechSlashStepPatch = (face: { x: number; y: number } | null | undefined, now: number, distPx = WT_SLASH_STEP_PX): {
  lungeVx: number; lungeVy: number; lungeUntil: number; lungeMs: number; lungeShape: 'step'; lungeHoldUntil: number;
} => {
  const fx = face?.x ?? 1, fy = face?.y ?? 0;
  const l = Math.hypot(fx, fy);
  const ux = l > 1e-6 ? fx / l : 1, uy = l > 1e-6 ? fy / l : 0;
  const ms = gunTechSlashStepMs(distPx);
  const v = brawlerStepSpeed(Math.max(0, distPx), Math.max(1, ms));
  return { lungeVx: ux * v, lungeVy: uy * v, lungeUntil: now + ms, lungeMs: ms, lungeShape: 'step', lungeHoldUntil: 0 };
};
/** 溜め斬りの踏み込みの長さ(ms): 距離に比例(速さは WT_SLASH_STEP_PX / WT_SLASH_STEP_MS のまま)。 */
export const gunTechSlashStepMs = (distPx: number): number => Math.round(Math.max(0, distPx) * (WT_SLASH_STEP_MS / WT_SLASH_STEP_PX));
/** 溜め斬りが斬りに行ける敵の距離(当たりの箱の縁まで・px): 近接の届く距離 + 踏み込み(を少し内側)。 */
export const gunTechSlashSeekPx = (meleeReachPx: number): number => meleeReachPx + WT_SLASH_STEP_PX - 8; // 踏み込み切った所で刃が届く(8px の余裕)
/** 溜め斬りの踏み込みで、敵の縁の手前に止まる隙間(px・刃が届く所で止まる)。 */
export const WT_SLASH_STOP_GAP_PX = 28;
/**
 * 溜め斬りの踏み込む距離(px): 敵の縁までの距離 edgePx から、手前の隙間を残して詰める(上限 WT_SLASH_STEP_PX)。
 * 敵が居ない時は WT_SLASH_STEP_PX(向いている方へ空振りの踏み込み)。
 */
export const gunTechSlashStepDist = (edgePx: number | null): number =>
  edgePx === null ? WT_SLASH_STEP_PX : Math.max(0, Math.min(WT_SLASH_STEP_PX, edgePx - WT_SLASH_STOP_GAP_PX));

// ── 溜めの色と粒の寄り方(絵だけ・§1) ─────────────────────────────────────

/** 溜めの光の色(系統ごと)。glow=外の光と粒・core=芯。 */
export const gunTechChargeColors = (tech: WeaponTechniqueKey): { glow: number; core: number } => {
  switch (tech) {
    case 'charge-slash': return { glow: 0xe2e8f0, core: 0xf8fafc }; // 鋼の白
    case 'curse-kill': return { glow: 0xe8b25a, core: 0xf6dcaa }; // 濁った琥珀
    case 'fast-scan': return { glow: 0x9fd8d0, core: 0xdcf5f1 }; // スキャンの燐光
    case 'headshot': return { glow: 0x7cc4ff, core: 0xdff1ff }; // 段階メーターと同じ青
    case 'frost-shot': return { glow: 0xa5e6ff, core: 0xeefaff }; // 氷槍の冷気
    case 'meteor': case 'meteor-drop': return { glow: 0x9fd8ff, core: 0xe8f6ff }; // 星の光
    case 'stay-gold': return { glow: 0xf2c75c, core: 0xfff1c4 }; // 金
    case 'black-hole': return { glow: 0xcfd6dc, core: 0xffffff }; // 吸い込む白(紫は敵の色なので使わない)
    case 'gaze': return { glow: 0xff8a5a, core: 0xfff0e6 }; // 眼の光線と同じ橙
    default: return { glow: 0xffcf7a, core: 0xfff3d6 }; // 銃火
  }
};

/**
 * 粒の寄ってくる所の形(dx は向いている方が正)。溜め斬り=横一文字から寄る・高速スキャン=向いている方の扇から寄る。他は周り全体のまま。
 */
export const gunTechMoteOffset = (tech: WeaponTechniqueKey, dx: number, dy: number): { dx: number; dy: number } => {
  if (tech === 'charge-slash') return { dx: dx * 1.5, dy: dy * 0.12 };
  if (tech === 'fast-scan') {
    const r = Math.hypot(dx, dy / 0.75);
    const a = Math.sin(Math.atan2(dy / 0.75, dx)) * 0.55; // ±約31°の扇
    return { dx: Math.cos(a) * r * 1.15, dy: Math.sin(a) * r * 0.75 };
  }
  return { dx, dy };
};

/**
 * ヘッドショットの段階メーターの1区切りの見え方(絵だけ)。段を跨いだ瞬間に白く光り(100ms)・縦に跳ねる(1.0→1.6→1.0)。
 * 3段目が溜まり切った後は脈打つ(α0.75〜1.0・周期350ms)。i=区切りの番号(0..2)・heldMs=押してからの長さ。
 */
export const headshotSegmentFx = (i: number, heldMs: number): { white: number; scaleY: number; alpha: number } => {
  const crossMs = WT_HEADSHOT_STAGE_MS[i];
  if (crossMs === undefined || heldMs < crossMs) return { white: 0, scaleY: 1, alpha: 1 };
  const since = heldMs - crossMs;
  const white = since < 100 ? 1 - since / 100 : 0;
  // 跳ね: 70ms で減速しながら 1.6 へ・110ms で加減速しながら 1.0 へ。
  let scaleY = 1;
  if (since < 70) { const u = since / 70; scaleY = 1 + 0.6 * (1 - (1 - u) * (1 - u)); }
  else if (since < 180) scaleY = 1 + 0.6 * (1 - easeInOutT((since - 70) / 110));
  const last = i === WT_HEADSHOT_STAGE_MS.length - 1;
  const alpha = last && since >= 180 ? 0.875 + 0.125 * Math.cos(((since - 180) / 350) * Math.PI * 2) : 1;
  return { white, scaleY, alpha };
};

// ── 第2便の技の形(§2 第2便・すべて純関数) ─────────────────────────────────

const unitOr = (d: { x: number; y: number } | null | undefined, fx = 1, fy = 0): { x: number; y: number } => {
  const x = d?.x ?? fx, y = d?.y ?? fy;
  const l = Math.hypot(x, y);
  return l > 1e-6 ? { x: x / l, y: y / l } : { x: fx, y: fy };
};

/** 加速→減速の速さの形(0..1 の進み u に対する速さの倍率・0→π/2→0・0..1 で積むと1)。 */
export const bellSpeed = (u: number): number => (u <= 0 || u >= 1 ? 0 : (Math.PI / 2) * Math.sin(Math.PI * u));
/** bellSpeed を積んだ進み(0..1・加減速つき)。 */
export const bellProgress = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : (1 - Math.cos(Math.PI * u)) / 2);

/** 焼夷弾・凍結弾の投げる先: 一番近い敵の足元。居なければ向いている方の前方 WT_LOB_FORWARD_PX。 */
export const lobTarget = (
  from: { x: number; y: number }, enemyFoot: { x: number; y: number } | null, face: { x: number; y: number } | null | undefined,
): { x: number; y: number } => {
  if (enemyFoot) return { x: enemyFoot.x, y: enemyFoot.y };
  const u = unitOr(face);
  return { x: from.x + u.x * WT_LOB_FORWARD_PX, y: from.y + u.y * WT_LOB_FORWARD_PX };
};

/** 放物線の点(地面の点と高さ)。u=0..1。地面の上は等速で進み、高さは 4·peak·u(1−u)(上がる時は減速・落ちる時は加速)。 */
export const lobPoint = (
  sx: number, sy: number, tx: number, ty: number, u: number, peakPx: number,
): { x: number; y: number; h: number } => {
  const k = Math.max(0, Math.min(1, u));
  return { x: sx + (tx - sx) * k, y: sy + (ty - sy) * k, h: 4 * peakPx * k * (1 - k) };
};

/** 円の中か(冷気・ブラックホールの判定と、絵の大きさを同じ式で持つ)。 */
export const insideCircle = (cx: number, cy: number, r: number, x: number, y: number): boolean => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

/** 流星の落ちる所: 自分の周り 360° に等間隔(向いている方から始める)。 */
/** 流星の輪の半径の下限(px・足元に落ちない)。 */
export const WT_METEOR_RING_MIN_PX = 90;
/**
 * 流星の輪の半径(px): 見えている一番近い敵が居れば、その敵までの距離(足元から)に合わせる(下限 WT_METEOR_RING_MIN_PX・上限 maxPx)。
 * 居なければ WT_METEOR_RING_PX。輪の1発目はその敵の方(meteorRingPoints の face を敵の向きにする)。
 */
export const meteorRingRadius = (enemyDistPx: number | null, maxPx: number): number =>
  enemyDistPx === null ? WT_METEOR_RING_PX : Math.max(WT_METEOR_RING_MIN_PX, Math.min(Math.max(WT_METEOR_RING_PX, maxPx), enemyDistPx));
export const meteorRingPoints = (
  cx: number, cy: number, face: { x: number; y: number } | null | undefined, n = WT_METEOR_COUNT, r = WT_METEOR_RING_PX,
): { x: number; y: number; a: number }[] => {
  const u = unitOr(face);
  const a0 = Math.atan2(u.y, u.x);
  return Array.from({ length: Math.max(0, n) }, (_, i) => {
    const a = a0 + (Math.PI * 2 * i) / n;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, a };
  });
};

/** 流星の落ちる時刻の遅れの上限(ms)。 */
export const METEOR_LAND_STAGGER_MS = 100;
/**
 * 流星の i 発目(meteorRingPoints の並び=時計回り)の落ちる時刻の遅れ(ms・0〜METEOR_LAND_STAGGER_MS 未満)。
 * 時計回りに連なって落ちる(i が増えるほど遅い)。seed=その発動の固定シード(1発ごとの揺らぎだけを変える)。
 */
export const meteorLandDelayMs = (i: number, n = WT_METEOR_COUNT, seed = 0): number => {
  if (n <= 0) return 0;
  const step = METEOR_LAND_STAGGER_MS / n;
  let h = Math.imul((i + 1) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed + 0x27d4eb2f, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 13;
  const j = ((h >>> 0) % 1000) / 1000;
  return Math.round((Math.max(0, Math.min(n - 1, i)) + 0.8 * j) * step);
};

/** ステップ撃ちの道筋。arc=敵を中心に時計回り(画面の向き)/ line=敵が居ない時は向いている方の右(時計回り)へまっすぐ。 */
export type StepShotPlan =
  | { kind: 'arc'; cx: number; cy: number; r: number; a0: number; dTheta: number }
  | { kind: 'line'; dirX: number; dirY: number; dist: number };
/** 回り込みの半径の下限(敵に重なっている時に角度が開き過ぎないように)。 */
export const WT_STEP_MIN_RADIUS_PX = 60;
export const stepShotPlan = (
  self: { x: number; y: number }, enemy: { x: number; y: number } | null, face: { x: number; y: number } | null | undefined,
): StepShotPlan => {
  if (enemy) {
    const dx = self.x - enemy.x, dy = self.y - enemy.y;
    const d = Math.hypot(dx, dy);
    if (d > 1e-3) {
      const r = Math.max(WT_STEP_MIN_RADIUS_PX, d);
      // 弧の長さ=WT_STEP_ARC_PX(半径が小さい時も半周まで)。画面は y が下向きなので、角度を増やす向き=時計回り。
      return { kind: 'arc', cx: enemy.x, cy: enemy.y, r, a0: Math.atan2(dy, dx), dTheta: Math.min(Math.PI, WT_STEP_ARC_PX / r) };
    }
  }
  const u = unitOr(face);
  return { kind: 'line', dirX: -u.y, dirY: u.x, dist: WT_STEP_ARC_PX };
};
/** ステップ撃ちの、進み u(0..1)の時の速さ(px/秒・gameTime)。durMs=全体の長さ。弧は接線の向き・加速→減速。 */
export const stepShotVelocity = (plan: StepShotPlan, u: number, durMs: number): { vx: number; vy: number } => {
  const k = bellSpeed(u) / Math.max(1e-3, durMs / 1000);
  if (plan.kind === 'line') return { vx: plan.dirX * plan.dist * k, vy: plan.dirY * plan.dist * k };
  const a = plan.a0 + plan.dTheta * bellProgress(u);
  const sp = plan.r * plan.dTheta * k;
  return { vx: -Math.sin(a) * sp, vy: Math.cos(a) * sp };
};
/** ステップ撃ちの、進み u の時の位置(弧なら中心からの位置・line なら出発からのずれ)。テストと絵の先読み用。 */
export const stepShotOffset = (plan: StepShotPlan, u: number): { x: number; y: number } => {
  const s = bellProgress(u);
  if (plan.kind === 'line') return { x: plan.dirX * plan.dist * s, y: plan.dirY * plan.dist * s };
  const a = plan.a0 + plan.dTheta * s;
  return { x: plan.cx + Math.cos(a) * plan.r, y: plan.cy + Math.sin(a) * plan.r };
};

/**
 * ステップ撃ちの側転の回る向き(絵だけ): 道筋の始まり→終わりの横の進み。右へ進む=時計回り(+1)/左へ=反時計回り(-1)
 * (転がる車輪と同じ向き)。横にほとんど動かない時は回り込みと同じ時計回り。
 */
export const stepShotRollSign = (plan: StepShotPlan): 1 | -1 => {
  const a = stepShotOffset(plan, 0), b = stepShotOffset(plan, 1);
  return b.x - a.x < -1 ? -1 : 1;
};
/** ステップ撃ちの側転の姿(絵だけ): 高さ(px・放物線)と体の回り(ラジアン・0→sign×2π・前半で加速/後半で減速)。 */
export const stepShotPose = (u: number, sign: 1 | -1 = 1, peakPx = WT_STEP_PEAK_PX): { h: number; spin: number } => {
  const k = Math.max(0, Math.min(1, u));
  return { h: 4 * peakPx * k * (1 - k), spin: sign * Math.PI * 2 * bellProgress(k) };
};
/**
 * ステップ撃ちの出始めのスロー(社長が名指し・triggerTimeSlow に渡す: 倍率・実時間の長さ・保持)。
 * 回り込みの前半(gameTime で stepMs/2)の間にスローが明けるように、保持(その3割)→等速へ戻る(easeOutCubic・平均0.75=7割)で割り付ける
 * =着地の後にスローを残さない。
 */
export const stepShotSlow = (stepMs = WT_STEP_MS, scale = WT_STEP_SLOW_SCALE): { scale: number; durationMs: number; holdMs: number } => {
  const half = stepMs / 2;
  const holdMs = Math.round((half * 0.3) / scale);
  const rampMs = Math.floor((half * 0.7) / (scale + (1 - scale) * 0.75));
  return { scale, durationMs: holdMs + rampMs, holdMs };
};

/** STAY GOLD: 下がる向き(向いている方の逆)。 */
export const stayGoldDir = (face: { x: number; y: number } | null | undefined): { x: number; y: number } => {
  const u = unitOr(face);
  return { x: -u.x, y: -u.y };
};
/** STAY GOLD: 敵を跳び越えて着く先の、敵の向こう側の余り(px)。 */
export const WT_STAY_GOLD_OVERSHOOT_PX = 80;
/**
 * STAY GOLD の跳び方(社長指示2026-12-05「ステイゴールドとか敵に向かって行かない」):
 * 見えている一番近い敵が居れば、その敵の方へ跳んで上を越える(距離=敵まで+WT_STAY_GOLD_OVERSHOOT_PX・上限 maxPx)。
 * 居なければ今まで通り向いている方の逆へ WT_STAY_GOLD_DIST_PX。宙の長さは距離に比例(速さは WT_STAY_GOLD_DIST_PX / WT_STAY_GOLD_AIR_MS のまま)。
 */
export const stayGoldPlan = (
  self: { x: number; y: number }, enemy: { x: number; y: number } | null, face: { x: number; y: number } | null | undefined, maxPx: number,
): { dir: { x: number; y: number }; dist: number; airMs: number } => {
  let dir = stayGoldDir(face);
  let dist = WT_STAY_GOLD_DIST_PX;
  if (enemy) {
    const dx = enemy.x - self.x, dy = enemy.y - self.y;
    const d = Math.hypot(dx, dy);
    if (d > 1e-3) {
      dir = { x: dx / d, y: dy / d };
      dist = Math.max(WT_STAY_GOLD_DIST_PX * 0.5, Math.min(Math.max(WT_STAY_GOLD_DIST_PX, maxPx), d + WT_STAY_GOLD_OVERSHOOT_PX));
    }
  }
  return { dir, dist, airMs: Math.round(dist * (WT_STAY_GOLD_AIR_MS / WT_STAY_GOLD_DIST_PX)) };
};
/** STAY GOLD の、進み u(0..1)の時の速さ(px/秒・gameTime)。加速→減速で distPx 進む。 */
export const stayGoldVelocity = (dir: { x: number; y: number }, u: number, airMs = WT_STAY_GOLD_AIR_MS, distPx = WT_STAY_GOLD_DIST_PX): { vx: number; vy: number } => {
  const k = (distPx * bellSpeed(u)) / Math.max(1e-3, airMs / 1000);
  return { vx: dir.x * k, vy: dir.y * k };
};
/** STAY GOLD の宙の姿(絵だけ): 高さ(px)と体の回り(ラジアン・1回転・前半で加速/後半で減速)。 */
export const stayGoldPose = (u: number): { h: number; spin: number } => {
  const k = Math.max(0, Math.min(1, u));
  return { h: 4 * WT_STAY_GOLD_PEAK_PX * k * (1 - k), spin: -Math.PI * 2 * bellProgress(k) };
};
/**
 * STAY GOLD の連射の時刻(宙に上がってからの ms)。0, 40, … 宙の長さ未満。宙が長い(遠くへ跳ぶ)時は発数を増やさず間隔を広げる
 * (発数=基準の宙 WT_STAY_GOLD_AIR_MS の時と同じ=威力は跳ぶ距離で変わらない)。
 */
export const stayGoldShotTimes = (airMs = WT_STAY_GOLD_AIR_MS, stepMs = WT_STAY_GOLD_SHOT_MS): number[] => {
  const n = Math.max(1, Math.ceil(WT_STAY_GOLD_AIR_MS / stepMs));
  const step = airMs > WT_STAY_GOLD_AIR_MS ? airMs / n : stepMs;
  const out: number[] = [];
  for (let t = 0; t < airMs - 1e-6 && out.length < n; t += step) out.push(t);
  return out;
};

/** 凝視: アイレーザーの照射の太さ(半幅)・届く距離・1回の威力を、技の倍率にした値。 */
export const gazeBeamParams = (halfWidth: number, range: number, pulseDamage: number): { halfWidth: number; range: number; pulseDamage: number } => ({
  halfWidth: halfWidth * WT_GAZE_WIDTH_MULT,
  range: range * WT_GAZE_RANGE_MULT,
  pulseDamage: Math.max(1, Math.round(pulseDamage * WT_GAZE_DAMAGE_MULT)),
});

// ── 呪い殺す: 弾き出してから爆ぜる(社長指示2026-12-05「少しプレイヤーから弾いてから爆発」) ─────────────

/** 弾き出される1発(位置は gameTime の式だけで決まる=状態を積まない)。x0,y0=回っていた所 / x1,y1=止まって爆ぜる所。 */
export interface CurseFling { id: string; x0: number; y0: number; x1: number; y1: number; at: number; until: number; dmg: number; i: number }

/**
 * 回っている弾を軌道の根元(主人公の足元)から外向きへ WT_CURSE_FLING_PX 弾き出す道筋。全弾が同じ時刻(at+WT_CURSE_FLING_MS)に止まる=同時に爆ぜる。
 * 根元と重なっている弾(向きが無い)は輪の上の均等な向きへ。
 */
export const curseFlings = (
  poses: readonly { x: number; y: number }[], rootX: number, rootY: number, at: number, dmg: number, idBase: string,
): CurseFling[] => poses.map((q, i) => {
  let dx = q.x - rootX, dy = q.y - rootY;
  let l = Math.hypot(dx, dy);
  if (l < 1e-3) { const a = (Math.PI * 2 * i) / Math.max(1, poses.length); dx = Math.cos(a); dy = Math.sin(a); l = 1; }
  dx /= l; dy /= l;
  return { id: `${idBase}-${i}`, x0: q.x, y0: q.y, x1: q.x + dx * WT_CURSE_FLING_PX, y1: q.y + dy * WT_CURSE_FLING_PX, at, until: at + WT_CURSE_FLING_MS, dmg, i };
});

/** 弾き出しの進み(0..1): 加速して減速しながら止まる(慣性・3次の出入り)。 */
export const curseFlingEase = (u: number): number => {
  const t = Math.max(0, Math.min(1, u));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** gameTime での位置(絵の尾もこの式で過去の点を取る)。 */
export const curseFlingPos = (f: Pick<CurseFling, 'x0' | 'y0' | 'x1' | 'y1' | 'at' | 'until'>, gameTime: number): { x: number; y: number } => {
  const k = curseFlingEase((gameTime - f.at) / Math.max(1, f.until - f.at));
  return { x: f.x0 + (f.x1 - f.x0) * k, y: f.y0 + (f.y1 - f.y0) * k };
};

// ── 呪い殺す: 溜めの間に周りへ亡霊の花が咲く(社長指示2026-12-05・絵だけ・判定なし) ─────────────
// 素材は亡霊の花そのもの(props/wraith-growths の 4〜7 コマ)。時計は溜めと同じ実時間(Date.now)。

/** 咲いている花の輪(1回の溜めで1つ)。x,y=咲き始めた時の主人公の足元(花は地面に生える=主人公が動いても付いて来ない)。 */
export interface CurseBloom { x: number; y: number; startAt: number; endAt: number | null; fired: boolean; seed: number }
/** 1本の花の置き方(足元からのずれ・絵のコマ・大きさ・左右・咲き始めるまで)。 */
export interface CurseFlower { dx: number; dy: number; variant: number; scale: number; flip: boolean; appearMs: number; phase: number }

export const CURSE_FLOWER_MAX = 10;
/** 溜まる(0.5秒)までに咲く本数。残りは溜まった後に間をあけて咲く。 */
export const CURSE_FLOWER_EARLY = 6;
const CURSE_FLOWER_EARLY_GAP_MS = 62;
const CURSE_FLOWER_LATE_GAP_MS = 190;
/** 1本が伸び切るまで(ms)。 */
export const CURSE_FLOWER_GROW_MS = 380;
/** 溜めが消えた時に萎んで消えるまで(ms)。 */
export const CURSE_FLOWER_WILT_MS = 700;
/** 放った時に散って消えるまで(ms)。 */
export const CURSE_FLOWER_SCATTER_MS = 150;
const CURSE_FLOWER_R_MIN = 40;
const CURSE_FLOWER_R_MAX = 110;

const bloomRand = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

/**
 * 花の並び(seed で固定)。角度は輪を10に割って揺らす(偏らない・等間隔にもしない)。半径は 40〜110px・地面に倒した楕円(縦は 0.6 倍)。
 * 咲く順は輪の上を飛び飛びに(隣が続けて咲かない)。
 */
export const curseBloomFlowers = (seed: number): CurseFlower[] => {
  const r = bloomRand(seed);
  const order = [0, 5, 2, 7, 4, 9, 1, 6, 3, 8];
  const a0 = r() * Math.PI * 2;
  return order.map((slot, k) => {
    const a = a0 + (Math.PI * 2 * slot) / CURSE_FLOWER_MAX + (r() - 0.5) * 0.45;
    const rad = CURSE_FLOWER_R_MIN + (CURSE_FLOWER_R_MAX - CURSE_FLOWER_R_MIN) * (0.15 + 0.85 * r());
    const appearMs = k < CURSE_FLOWER_EARLY
      ? k * CURSE_FLOWER_EARLY_GAP_MS + r() * 30
      : (CURSE_FLOWER_EARLY - 1) * CURSE_FLOWER_EARLY_GAP_MS + (k - CURSE_FLOWER_EARLY + 1) * CURSE_FLOWER_LATE_GAP_MS + r() * 60;
    return {
      dx: Math.cos(a) * rad, dy: Math.sin(a) * rad * 0.6,
      variant: 4 + Math.floor(r() * 4), scale: 0.55 + r() * 0.3, flip: r() < 0.5, appearMs, phase: r() * Math.PI * 2,
    };
  });
};

/**
 * いまの1本の姿(null=見えない)。rise=伸び(0..1.08・伸び切る直前に少し行き過ぎて戻る)/ alpha / puff=散る時の膨らみ(1..)。
 * 溜めが消えた(endAt・fired=false)=ゆっくり萎む。放った(fired)=一瞬で散る。endAt より後に咲く予定だった花は咲かない。
 */
export const curseFlowerState = (b: CurseBloom, f: CurseFlower, now: number): { rise: number; alpha: number; puff: number } | null => {
  const bornAt = b.startAt + f.appearMs;
  if (b.endAt !== null && bornAt >= b.endAt) return null;
  const at = b.endAt !== null ? Math.min(now, b.endAt) : now;
  const u = Math.max(0, Math.min(1, (at - bornAt) / CURSE_FLOWER_GROW_MS));
  if (u <= 0) return null;
  // 伸び: 加速して出て、伸び切る前に少し行き過ぎて戻る(back-out)。
  const c1 = 1.4, c3 = c1 + 1;
  let rise = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  let alpha = Math.min(1, u * 3);
  let puff = 1;
  if (b.endAt !== null && now > b.endAt) {
    const e = now - b.endAt;
    if (b.fired) {
      const v = Math.min(1, e / CURSE_FLOWER_SCATTER_MS);
      alpha *= 1 - v * v; // 加速しながら消える
      puff = 1 + 0.25 * Math.sin(v * Math.PI * 0.5);
      if (v >= 1) return null;
    } else {
      const v = Math.min(1, e / CURSE_FLOWER_WILT_MS);
      const w = v * v * (3 - 2 * v);
      rise *= 1 - 0.75 * w; // 萎んで沈む
      alpha *= 1 - w;
      if (v >= 1) return null;
    }
  }
  return { rise: Math.max(0, rise), alpha, puff };
};

/** 輪が全部消え終わったか(片付けてよい)。 */
export const curseBloomDone = (b: CurseBloom | null, now: number): boolean =>
  !!b && b.endAt !== null && now - b.endAt > (b.fired ? CURSE_FLOWER_SCATTER_MS : CURSE_FLOWER_WILT_MS) + 50;
