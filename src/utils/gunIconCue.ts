// 撃つ瞬間の銃の絵(社長案「各銃で、撃つ時(技も)にアイコンで使ってる銃の絵を使って撃つ瞬間だけ連動して挙動を表示」)。
// 描画は pixiScene(drawGunIconCue)。ここは「いつ・どの銃が撃ったか」と「経過時間→動き」を決める純関数だけ(PixiJS を import しない)。
// ★判定・弾・射撃のタイミングには触らない。撃った時刻は既存の `weapon.lastFired`(通常・技・全弾発射の各発が
// weaponAfterGunShot で書く)と `weapon.manualLastFired`(手動撃ち)から読むだけ。
// ★技の時も通常の射撃と同じ大きさ・長さ・反動(社長指示「技だけ大きくとかはやめて」)。

import type { Weapon } from '../types/game';

/**
 * 出すか。`?gunicon=1` なら出す・`?gunicon=0` なら出さない・指定なしなら練習の部屋(変異体対策室・弱点実験室・案山子)の時だけ。
 * 本編では出さない(社長が見てから広げる)。
 */
export const gunIconCueEnabled = (param: string | null, practiceRun: boolean): boolean => {
  if (param === '1' || param === 'true') return true;
  if (param === '0' || param === 'false') return false;
  return practiceRun;
};

export interface GunShotMark { weaponId: string; key: string; at: number; category?: string; cooldown?: number }

/**
 * いちばん新しく撃った銃(近接は除く)。全弾発射は銃を持ち替えながら撃つので「構えている銃」ではなく全部の銃から探す。
 * 撃った記録が無ければ null。
 */
export const latestPlayerGunShot = (weapons: readonly Weapon[]): GunShotMark | null => {
  let best: GunShotMark | null = null;
  for (const w of weapons) {
    if (w.isMelee || !w.key) continue;
    const at = Math.max(w.lastFired || 0, w.manualLastFired || 0);
    if (at <= 0) continue;
    if (!best || at > best.at) best = { weaponId: w.id, key: w.key, at, category: w.category, cooldown: w.cooldown };
  }
  return best;
};

/**
 * 動きの種類(社長「ショットガンならポンプアクションみたいにカシャッと前後に」「ハンドガンなら反動で少し上向いてから消える」
 * 「マシンピストルなどの連射系は打ち切るまで消えずに小振動」)。
 * 連射系=撃つ間隔が GUN_ICON_RAPID_COOLDOWN_MS 以下の銃(マシンピストル・火炎放射器・アイレーザー・ガンブレード=150〜200ms)。種類より先に見る。
 */
export type GunIconKind = 'shotgun' | 'handgun' | 'rifle' | 'rapid';
export const GUN_ICON_RAPID_COOLDOWN_MS = 250;
export const gunIconKind = (category: string | undefined, cooldown: number | undefined): GunIconKind => {
  if (cooldown !== undefined && cooldown > 0 && cooldown <= GUN_ICON_RAPID_COOLDOWN_MS) return 'rapid';
  if (category === 'shotgun') return 'shotgun';
  if (category === 'handgun' || category === 'phill') return 'handgun';
  return 'rifle'; // ライフル・グレネード系・その他
};

/** 1発の絵が出ている長さ(ms・最後の GUN_ICON_FADE_MS で薄くなる)。撮って決めた値。 */
export const GUN_ICON_DUR_MS: Readonly<Record<Exclude<GunIconKind, 'rapid'>, number>> = { handgun: 560, shotgun: 720, rifle: 640 };
export const GUN_ICON_FADE_MS = 150;
/** 連射系: 最後の1発から、構えたまま待つ長さ+薄くなる長さ(他の銃の余韻と同じくらい)。 */
export const GUN_ICON_RAPID_TAIL_MS = 420;
/** 連射系: 前の1発からこの間隔以内に次が来たら「撃ち続けている」(出し直さずに震えを足す)。 */
export const GUN_ICON_RAPID_STREAM_GAP_MS = 400;
export const GUN_ICON_RAPID_KICK = 0.45;      // 連射系の1発ごとの後ろへの跳ね(反動に対する割合)
export const GUN_ICON_RAPID_SHAKE_DEG = 6;   // 連射系の1発ごとの上下の振れ(度・交互)

export interface GunIconPose {
  /** 銃口の向きへのずれ(反動の大きさを 1 とした単位。+ が前・− が後ろ)。 */
  push: number;
  /** 銃口の跳ね上がり(ラジアン。+ が画面の上)。 */
  rot: number;
  /** 大きさの倍率(出た瞬間に少し小さい所から張る)。 */
  scale: number;
  alpha: number;
}

const DEG = Math.PI / 180;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOutCubic = (x: number): number => 1 - (1 - clamp01(x)) ** 3;
const easeInOutCubic = (x: number): number => { const v = clamp01(x); return v < 0.5 ? 4 * v * v * v : 1 - (-2 * v + 2) ** 3 / 2; };
const easeInQuad = (x: number): number => clamp01(x) ** 2;
/** a→b を時刻 t0..t1 で動かす(イージングつき)。t0 より前は a・t1 より後は b。 */
const seg = (t: number, t0: number, t1: number, a: number, b: number, ease: (x: number) => number): number =>
  a + (b - a) * ease((t - t0) / (t1 - t0));
/** 減衰振動で from→0 へ戻す(行き過ぎて戻る)。u=経過ms・k=減衰の速さ・hz=1秒あたりの往復。 */
const settle = (from: number, u: number, k: number, hz: number): number =>
  from * Math.exp(-k * u / 1000) * Math.cos(2 * Math.PI * hz * u / 1000);

/** 出る時(濃さ 0→1・大きさ 0.85→1)と消える時(最後の GUN_ICON_FADE_MS で加速しながら抜ける)。 */
const envelope = (e: number, dur: number): { alpha: number; scale: number } => {
  const fadeIn = clamp01(e / 8);
  const fadeOut = e < dur - GUN_ICON_FADE_MS ? 1 : 1 - easeInQuad((e - (dur - GUN_ICON_FADE_MS)) / GUN_ICON_FADE_MS);
  return { alpha: Math.max(0, Math.min(fadeIn, fadeOut)), scale: 0.85 + 0.15 * easeOutCubic(e / 20) };
};

/** 撃った瞬間の共通: 前へ押し出し(0〜20ms)→反動で後ろへ(20〜kickEnd)。 */
const kickPush = (e: number, back: number, kickEnd: number): number =>
  e < 20 ? seg(e, 0, 20, 0, 0.4, easeOutCubic) : seg(e, 20, kickEnd, 0.4, -back, easeOutCubic);

/**
 * ハンドガン: 撃った瞬間に反動で銃口が上へ跳ね上がる(〜70msで24°・行き過ぎて少し戻り16°あたりで止まる)→
 * 少し上向いたまま一瞬止まる(〜400ms)→ 下りながら消える。
 */
const handgunPose = (e: number): Omit<GunIconPose, 'alpha' | 'scale'> => {
  const HOLD = 16 * DEG, PEAK = 24 * DEG;
  let rot: number;
  if (e < 70) rot = seg(e, 0, 70, 0, PEAK, easeOutCubic);
  else if (e < 400) rot = HOLD + settle(PEAK - HOLD, e - 70, 9, 2.2);
  else rot = seg(e, 400, 560, HOLD + settle(PEAK - HOLD, 330, 9, 2.2), 0, easeInOutCubic);
  const push = e < 90 ? kickPush(e, 0.8, 90) : settle(-0.8, e - 90, 10, 2.5);
  return { push, rot };
};

/**
 * ショットガン: 反動で後ろへ跳ねる(〜90ms)→ 戻る(〜230ms)→ 一拍 → ポンプ「カシャッ」(270〜330ms 後ろへ・330〜380ms 前へ・
 * 前で止まって少し揺れる)→ 構え直して消える。
 */
const shotgunPose = (e: number): Omit<GunIconPose, 'alpha' | 'scale'> => {
  let push: number;
  if (e < 90) push = kickPush(e, 1, 90);
  else if (e < 270) push = settle(-1, e - 90, 14, 2.4);
  else if (e < 330) push = seg(e, 270, 330, settle(-1, 180, 14, 2.4), -0.75, easeInOutCubic); // 引く
  else if (e < 380) push = seg(e, 330, 380, -0.75, 0.12, easeInOutCubic);                    // 押し戻す
  else push = settle(0.12, e - 380, 12, 4);                                                      // 前で止まる
  const pumpDip = e >= 330 && e < 450 ? -4 * DEG * Math.sin(Math.PI * (e - 330) / 120) : 0; // ポンプの押し戻しで銃口がわずかに沈んで戻る
  const rot = (e < 90 ? seg(e, 0, 90, 0, 12 * DEG, easeOutCubic) : settle(12 * DEG, e - 90, 10, 1.6)) + pumpDip;
  return { push, rot };
};

/** ライフル・その他: 反動(〜100ms)→ 長めの戻り → ボルトを引くような小さな後ろ前(340〜450ms)→ 構えの余韻。 */
const riflePose = (e: number): Omit<GunIconPose, 'alpha' | 'scale'> => {
  let push: number;
  if (e < 100) push = kickPush(e, 1, 100);
  else if (e < 340) push = settle(-1, e - 100, 10, 1.6);
  else if (e < 390) push = seg(e, 340, 390, settle(-1, 240, 10, 1.6), -0.35, easeInOutCubic);
  else if (e < 440) push = seg(e, 390, 440, -0.35, 0.05, easeInOutCubic);
  else push = settle(0.05, e - 440, 10, 3);
  const rot = e < 100 ? seg(e, 0, 100, 0, 10 * DEG, easeOutCubic) : settle(10 * DEG, e - 100, 8, 1.4);
  return { push, rot };
};

/** 1発ぶんの動き(連射系以外)。窓の外は null(描かない)。 */
export const gunIconPose = (kind: Exclude<GunIconKind, 'rapid'>, elapsedMs: number): GunIconPose | null => {
  const dur = GUN_ICON_DUR_MS[kind];
  if (!(elapsedMs >= 0) || elapsedMs >= dur) return null;
  const m = kind === 'handgun' ? handgunPose(elapsedMs) : kind === 'shotgun' ? shotgunPose(elapsedMs) : riflePose(elapsedMs);
  return { ...m, ...envelope(elapsedMs, dur) };
};

/**
 * 連射系: 撃ち続けている間は出したまま、1発ごとに小さく震える(後ろへ小さく跳ねて戻る+上下に交互のわずかな振れ)。
 * sinceStartMs=撃ち始めから(出る時の濃さ・大きさ)・sinceLastMs=最後の1発から・shotIndex=撃ち始めから何発目(0〜・上下の向きを交互に)。
 * 最後の1発から GUN_ICON_RAPID_TAIL_MS で消える(最後の GUN_ICON_FADE_MS で薄くなる)。
 */
export const gunIconRapidPose = (sinceStartMs: number, sinceLastMs: number, shotIndex: number): GunIconPose | null => {
  if (!(sinceLastMs >= 0) || !(sinceStartMs >= 0) || sinceLastMs >= GUN_ICON_RAPID_TAIL_MS) return null;
  const e = sinceLastMs;
  // 震えの大きさ(設計チャット: 0.3/±4° は止めた画で見えにくい=「動きは大きく」で 0.45/±6°)。
  const push = e < 25 ? seg(e, 0, 25, 0, -GUN_ICON_RAPID_KICK, easeOutCubic) : settle(-GUN_ICON_RAPID_KICK, e - 25, 18, 5);
  const sign = shotIndex % 2 === 0 ? 1 : -1;
  const rot = (e < 25 ? seg(e, 0, 25, 0, GUN_ICON_RAPID_SHAKE_DEG * DEG, easeOutCubic) : settle(GUN_ICON_RAPID_SHAKE_DEG * DEG, e - 25, 18, 5)) * sign + 2 * DEG; // 少し上向きで構えたまま
  const tail = GUN_ICON_RAPID_TAIL_MS - GUN_ICON_FADE_MS;
  const fadeOut = e < tail ? 1 : 1 - easeInQuad((e - tail) / GUN_ICON_FADE_MS);
  const restRot = e < tail ? rot : rot * (1 - easeInOutCubic((e - tail) / GUN_ICON_FADE_MS)); // 戻りながら消える
  return { push, rot: restRot, scale: 0.85 + 0.15 * easeOutCubic(sinceStartMs / 20), alpha: Math.max(0, Math.min(clamp01(sinceStartMs / 8), fadeOut)) };
};

/**
 * アイコンの絵の中で銃口が向いている角度(画面の向き・0=右・π=左・y は下が+)。絵ごとに描かれた向きが違うので1挺ずつ目で見て決めた
 * (public/sprites/weapons/*.png)。表に無い絵は左向き(π=いちばん多い向き)として扱う。
 */
const L = Math.PI;
export const GUN_ICON_MUZZLE_RAD: Readonly<Record<string, number>> = {
  'handgun-t1': 0, 'handgun-t2': -Math.PI / 2, 'handgun-t3': L,
  'rifle-t1': 0, 'rifle-t2': -0.4, 'rifle-t3': 2.6,
  'shotgun-t1': -0.9, 'shotgun-t2': -2.5, 'shotgun-t3': L,
  'phill-revolver': 2.8,
  'glauncher-t1': L, 'glauncher-t2': L, 'glauncher-t3': L,
  'handgun-t1-derringer': 0, 'handgun-t2-handcannon': 0, 'handgun-t3-piledriver': 0,
  'shotgun-t1-focus': L, 'shotgun-t2-suppress': 0, 'shotgun-t3-flamer': L,
  'rifle-t1-deserttech': 2.6, 'rifle-t2-heavysniper': 2.6, 'rifle-t3-railgun': 2.6,
  'glauncher-t1-rocket': 2.75, 'glauncher-t2-alchemy': L, 'glauncher-t3-signal': 2.68,
  'handgun-t1-crossbow': L, 'handgun-t2-dualrange': L, 'handgun-t3-gunblade': 2.64,
  'shotgun-t1-cycle': L, 'shotgun-t2-coil': L, 'shotgun-t3-homing': L,
  'rifle-t1-bolt': 2.5, 'rifle-t2-icelance': 2.4, 'rifle-t3-eyelaser': 2.5,
  'glauncher-t2-blob': L, 'shotgun-t2-satellite': -2.7, 'handgun-t2-scan': L,
};
export const gunIconMuzzleRad = (iconKey: string): number => GUN_ICON_MUZZLE_RAD[iconKey] ?? L;

/**
 * 射撃の向き aim(ラジアン)へ銃口を合わせる回転と、上下を返すか。逆さに見えない方(絵の「上」が画面の上を向く方)を選ぶ。
 * 返した後の銃口は必ず aim を向く(上下を返すと絵の中の銃口の角度は −muzzle になる)。
 */
export const gunIconOrient = (aim: number, muzzle: number): { rotation: number; flipY: boolean } => {
  const upKeep = Math.cos(aim - muzzle);  // そのまま回した時、絵の上が画面の上を向く度合い
  const upFlip = -Math.cos(aim + muzzle); // 上下を返して回した時の同じ度合い
  return upKeep >= upFlip ? { rotation: aim - muzzle, flipY: false } : { rotation: aim + muzzle, flipY: true };
};

/**
 * 絵の幅(プレイヤーの絵の幅に対する割合)。アイコンは銃の種類を問わず同じ枠に描かれているので、そのまま同じ幅にすると
 * 拳銃が小銃と同じ長さになる。種類で手に持った時の長さへ寄せる(撮って決めた値)。
 */
export const gunIconWidthOfPlayer = (key: string): number => {
  if (key.startsWith('handgun') || key.startsWith('phill')) return 0.55;
  if (key.startsWith('rifle')) return 0.9;
  return 0.8; // ショットガン・グレネード系
};
