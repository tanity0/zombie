// 撃つ瞬間の銃の絵(社長案「各銃で、撃つ時(技も)にアイコンで使ってる銃の絵を使って撃つ瞬間だけ連動して挙動を表示」)。
// 描画は pixiScene(drawGunIconCue)。ここは「いつ・どの銃が撃ったか」と「経過時間→動き」を決める純関数だけ(PixiJS を import しない)。
// ★判定・弾・射撃のタイミングには触らない。撃った時刻は既存の `weapon.lastFired`(通常・技・全弾発射の各発が
// weaponAfterGunShot で書く)と `weapon.manualLastFired`(手動撃ち)から読むだけ。
// ★技の時も通常の射撃と同じ大きさ・長さ・反動(社長指示「技だけ大きくとかはやめて」)。

import type { Weapon } from '../types/game';

/** 絵が出ている長さ(ms)。出る→前へ→反動で後ろへ跳ねる→行き過ぎて戻る→薄くなって消える。 */
export const GUN_ICON_CUE_MS = 150;

/**
 * 出すか。`?gunicon=1` なら出す・`?gunicon=0` なら出さない・指定なしなら練習の部屋(変異体対策室・弱点実験室・案山子)の時だけ。
 * 本編では出さない(社長が見てから広げる)。
 */
export const gunIconCueEnabled = (param: string | null, practiceRun: boolean): boolean => {
  if (param === '1' || param === 'true') return true;
  if (param === '0' || param === 'false') return false;
  return practiceRun;
};

export interface GunShotMark { weaponId: string; key: string; at: number }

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
    if (!best || at > best.at) best = { weaponId: w.id, key: w.key, at };
  }
  return best;
};

export interface GunIconPose {
  /** 銃口の向きへのずれ(反動の大きさを 1 とした単位。+ が前・− が後ろ)。 */
  push: number;
  /** 銃口の跳ね上がり(0〜1。反動で後ろへ下がっている間だけ)。 */
  rise: number;
  /** 大きさの倍率(出た瞬間に少し小さい所から張る)。 */
  scale: number;
  alpha: number;
}

const easeOutCubic = (x: number): number => 1 - (1 - x) ** 3;
const easeInQuad = (x: number): number => x * x;

/**
 * 経過時間(ms)→動き。窓の外は null(描かない)。
 * 0〜12%: 前へ押し出す(減速しながら) / 12〜35%: 反動で後ろへ跳ねる(減速しながら) /
 * 35〜100%: 減衰しながら戻る(0 を行き過ぎて前へ少し出てから落ち着く)。濃さは 55% から加速しながら抜ける。
 */
export const gunIconPose = (elapsedMs: number, durMs = GUN_ICON_CUE_MS): GunIconPose | null => {
  if (!(elapsedMs >= 0) || elapsedMs >= durMs || durMs <= 0) return null;
  const t = elapsedMs / durMs;
  const FWD_END = 0.12, KICK_END = 0.35, FWD = 0.6;
  let push: number;
  if (t < FWD_END) push = FWD * easeOutCubic(t / FWD_END);
  else if (t < KICK_END) push = FWD + (-1 - FWD) * easeOutCubic((t - FWD_END) / (KICK_END - FWD_END));
  else {
    const u = (t - KICK_END) / (1 - KICK_END);
    push = -Math.exp(-3 * u) * Math.cos(Math.PI * 1.5 * u);
  }
  const rise = Math.max(0, -push);
  const scale = t < FWD_END ? 0.85 + 0.15 * easeOutCubic(t / FWD_END) : 1;
  const alpha = t < 0.04 ? t / 0.04 : t < 0.55 ? 1 : 1 - easeInQuad((t - 0.55) / 0.45);
  return { push, rise, scale, alpha: Math.max(0, Math.min(1, alpha)) };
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
