// 徘徊ボスの「気配」(research/ROAMING_PRESENCE.md)。近づくと演出が薄く始まり、濃くなる。
// 社長の言葉(2026-12-04)「徘徊で近づくとステージに特殊演出があるボス、亡霊とか湖とか、もう少し遠くにいても演出を薄くスタートさせてほしい」。
//
// ここは判定と曲線だけの純関数+モジュール内の小さな状態(PixiJS を読まない・Zustand に書かない)。
// - 計算して置く所: hooks/useGameLoop(毎フレーム・setRoamingPresence)。出撃ごとに resetRoamingPresence。
// - シミュ側(宇宙飛行群の残骸の間隔・通信の発火)は生の値(getRoamingPresence)を読む。
// - 描画側(亡霊の暗さ・湖の雨・雪)は pixiScene が2次の追従(stepCriticalSpring)を通して読む。
import type { Enemy } from '../types/game';
import { isCorpse } from './enemyUtils';
import { isWraithInBattle } from './wraithScript';
import { lakeLordEngaged, LAKE_LORD_TYPE } from './lakeLordScript';
import { lakeEdgeDistance, type LakeEllipse } from '../world/lakeArea';
import { RAIN_INTENSITY_HIGH_MIN, RAIN_MAX, RAIN_SPAWN_PER_FRAME, rainGust } from './weatherWet';
import { JUN_ESCORT_INDEX } from '../data/junEscortLines';

export { lakeEdgeDistance };

/** 気配を持つ徘徊ボス。 */
export type RoamingKind = 'wraith' | 'lake' | 'astro' | 'brawler';
export const ROAMING_KINDS: readonly RoamingKind[] = ['wraith', 'lake', 'astro', 'brawler'];

// ---- 距離(仮の値・社長が実機で詰める) ----
/** 亡霊: 体の中心どうし。 */
export const ROAMING_WRAITH_FAR_PX = 1800;
export const ROAMING_WRAITH_NEAR_PX = 900;
/** 湖: プレイヤーの中心から湖の縁まで。 */
export const ROAMING_LAKE_FAR_PX = 1400;
export const ROAMING_LAKE_NEAR_PX = 200;
/** 宇宙飛行群: 本体の足元とプレイヤーの中心(残骸の判定と同じ)。NEAR は残骸の「今の範囲」(ASTRO_RAIN_NEAR_PX)と同じ値。 */
export const ROAMING_ASTRO_FAR_PX = 1800;
export const ROAMING_ASTRO_NEAR_PX = 1000;
/** 拳鬼: 体の中心どうし(演出は無く、通信の発火にだけ使う=dist < FAR になったかだけ。NEAR・交戦の固定は無し)。 */
export const ROAMING_BRAWLER_FAR_PX = 1800;
/** 湖を出す時、プレイヤーから湖の縁までをこれだけ空ける(FAR + 300=出た時は雨が降っておらず、近づく過程がある)。 */
export const ROAMING_LAKE_SPAWN_EDGE_PAD_PX = 300;
export const ROAMING_LAKE_SPAWN_MIN_EDGE_PX = ROAMING_LAKE_FAR_PX + ROAMING_LAKE_SPAWN_EDGE_PAD_PX;

/** dist ≥ far で0、≤ near で1、間は加減速つきの曲線(smoothstep)。 */
export const presenceCurve = (dist: number, far: number, near: number): number => {
  if (!Number.isFinite(dist)) return 0;
  if (dist >= far) return 0;
  if (dist <= near) return 1;
  const u = (far - dist) / Math.max(1e-9, far - near);
  return u * u * (3 - 2 * u);
};

type PresenceEnemy = Pick<Enemy, 'type' | 'health' | 'corpseUntil' | 'libAlerted' | 'x' | 'y' | 'width' | 'height' | 'phantomUnique'>;
type PresencePlayer = { x: number; y: number; width: number; height: number; health: number };

export interface RoamingPresenceInput {
  enemies: readonly PresenceEnemy[];
  player: PresencePlayer;
  /** store の湖(無ければ null)。dryAt=干上がり始めた(=湖の主を倒した後)。 */
  lake: (LakeEllipse & { dryAt?: number }) | null;
}

const alive = (e: PresenceEnemy): boolean => !isCorpse(e) && e.health > 0;

/**
 * 4つの気配の生の値(0..1)。死体・倒した後・プレイヤーが倒れた後は0。
 * 亡霊・湖は交戦中を1に固定。宇宙飛行群は固定しない(距離だけ=護衛が見つけても遠くでは増えない)。
 */
export const computeRoamingPresence = (i: RoamingPresenceInput): Record<RoamingKind, number> => {
  const out: Record<RoamingKind, number> = { wraith: 0, lake: 0, astro: 0, brawler: 0 };
  const p = i.player;
  if (!(p.health > 0)) return out;
  const pcx = p.x + p.width / 2, pcy = p.y + p.height / 2;
  for (const e of i.enemies) {
    if (!alive(e)) continue;
    if (e.type === 'mutant-wraith') {
      const v = isWraithInBattle(e, p) ? 1
        : presenceCurve(Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height / 2 - pcy), ROAMING_WRAITH_FAR_PX, ROAMING_WRAITH_NEAR_PX);
      out.wraith = Math.max(out.wraith, v);
    } else if (e.type === 'mutant-astro') {
      const v = presenceCurve(Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height - pcy), ROAMING_ASTRO_FAR_PX, ROAMING_ASTRO_NEAR_PX);
      out.astro = Math.max(out.astro, v);
    } else if (e.type === 'guardian-phantom' && e.phantomUnique === 'brawler') {
      const d = Math.hypot(e.x + e.width / 2 - pcx, e.y + e.height / 2 - pcy);
      out.brawler = Math.max(out.brawler, d < ROAMING_BRAWLER_FAR_PX ? 1 : 0);
    }
  }
  const lk = i.lake;
  if (lk && lk.dryAt === undefined && i.enemies.some(e => e.type === LAKE_LORD_TYPE && alive(e))) {
    out.lake = lakeLordEngaged(lk, pcx, pcy) ? 1
      : presenceCurve(lakeEdgeDistance(lk, pcx, pcy), ROAMING_LAKE_FAR_PX, ROAMING_LAKE_NEAR_PX);
  }
  return out;
};

// ---- 置き場所(モジュール内の状態・setWraithAudioMix と同じ型) ----
const rawPresence: Record<RoamingKind, number> = { wraith: 0, lake: 0, astro: 0, brawler: 0 };
const announced = new Set<RoamingKind>();

/** DEV 用のつまみ `?presence=wraith:0.5,lake:1`(kind ごとに生の値を上書き)。読めない項目は無視。 */
export const parsePresenceOverride = (search: string): Partial<Record<RoamingKind, number>> => {
  const out: Partial<Record<RoamingKind, number>> = {};
  let raw: string | null = null;
  try { raw = new URLSearchParams(search).get('presence'); } catch { raw = null; }
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const [k, v] = part.split(':');
    const kind = (k ?? '').trim() as RoamingKind;
    const n = Number(v);
    if (ROAMING_KINDS.includes(kind) && v !== undefined && v.trim() !== '' && Number.isFinite(n)) out[kind] = Math.max(0, Math.min(1, n));
  }
  return out;
};
/** 本番ビルドでは常に空(import.meta.env.DEV の時だけ URL を読む)。 */
const PRESENCE_OVERRIDE: Partial<Record<RoamingKind, number>> =
  import.meta.env.DEV && typeof window !== 'undefined' ? parsePresenceOverride(window.location.search) : {};

export const setRoamingPresence = (kind: RoamingKind, raw: number): void => {
  rawPresence[kind] = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
};
/** 生の気配(DEV のつまみがあればそれで上書き)。 */
export const getRoamingPresence = (kind: RoamingKind): number => PRESENCE_OVERRIDE[kind] ?? rawPresence[kind];
/** 出撃ごとに消す(生の値と、通信の「1回だけ」の記録)。 */
export const resetRoamingPresence = (): void => {
  for (const k of ROAMING_KINDS) rawPresence[k] = 0;
  announced.clear();
  sortieRoster = null;
  for (const k of ROAMING_KINDS) follow[k] = { x: 0, v: 0 };
  followLastGt = null;
};

// ---- 共通の通信「この先、何かいる！」(§3) ----
export const ROAMING_PRESENCE_LINE = 'この先、何かいる！';
/** 通信を出す追従後の気配のしきい値(最初の兆しが見えてから言う=クリエイティブ監査)。 */
export const ROAMING_ANNOUNCE_MIN = 0.05;
/**
 * 通信を出すか(純関数・出すと決めたら done に記録する)。追従後の気配が初めて ROAMING_ANNOUNCE_MIN を超えた瞬間に1回だけ(1出撃・ボスごと)。
 * 練習ラン(対策室)とボスメーカーでは出さない(記録もしない)。
 */
export const presenceAnnounceDue = (
  kind: RoamingKind, raw: number, done: Set<RoamingKind>, opts: { practice: boolean; bossMaker: boolean },
): boolean => {
  if (opts.practice || opts.bossMaker) return false;
  if (!(raw > ROAMING_ANNOUNCE_MIN) || done.has(kind)) return false;
  done.add(kind);
  return true;
};
/** モジュールの記録で presenceAnnounceDue を引く(useGameLoop が毎フレーム呼ぶ)。 */
export const takePresenceAnnouncement = (kind: RoamingKind, opts: { practice: boolean; bossMaker: boolean }): boolean =>
  presenceAnnounceDue(kind, getRoamingFollow(kind), announced, opts);

/** 出撃開始時の各拠点 base-i に紐づく隊員(escort-i 等の割り当て)。出撃ごとに控え直す。 */
let sortieRoster: Record<string, number> | null = null;
/** 出撃開始時の割り当てを控える(まだ控えていない時だけ・護衛が1人も居なければ控えない)。 */
export const noteSortieRoster = (escorts: readonly { baseId: string; soldierIndex: number }[]): void => {
  if (sortieRoster || escorts.length === 0) return;
  const r: Record<string, number> = {};
  for (const e of escorts) if (r[e.baseId] === undefined) r[e.baseId] = e.soldierIndex;
  sortieRoster = r;
};
export const getSortieRoster = (): Readonly<Record<string, number>> | null => sortieRoster;

/**
 * 言う人=その区域の担当隊員(必ず誰かの名前になる=帯には落とさない)。
 * ①区域の拠点 base-i の隊員が護衛に居ればその人 ②居なければその拠点に割り当てられた隊員(baseSites[i].soldierIndex ≥ 0)
 * ③それも無ければ出撃開始時にその拠点に紐づいていた隊員(sortieRoster) ④どうしても取れない区域は名簿の先頭(ジュン除外)の隊員
 * (出撃時の割り当ての base の若い順の先頭・それも無ければ名簿の0番)。
 * excludeJun(ステージ4)ではジュンを除き、除いた結果の次の候補へ進む。nameOf=名簿の名前(gameStore の baseSoldierName)。
 */
export const pickAreaSpeaker = (i: {
  sector: number;
  escorts: readonly { baseId: string; soldierIndex: number }[];
  baseSites: readonly { id: string; soldierIndex: number }[];
  sortieRoster: Readonly<Record<string, number>> | null;
  excludeJun: boolean;
  nameOf: (soldierIndex: number) => string;
}): string => {
  const id = `base-${i.sector}`;
  const ok = (idx: number | undefined): idx is number => idx !== undefined && idx >= 0 && !(i.excludeJun && idx === JUN_ESCORT_INDEX);
  const esc = i.escorts.find(e => e.baseId === id && ok(e.soldierIndex));
  if (esc) return i.nameOf(esc.soldierIndex);
  const site = i.baseSites.find(b => b.id === id);
  if (site && ok(site.soldierIndex)) return i.nameOf(site.soldierIndex);
  const ro = i.sortieRoster;
  if (ro && ok(ro[id])) return i.nameOf(ro[id]);
  if (ro) {
    const keys = Object.keys(ro).sort((a, b) => (Number(a.replace(/\D+/g, '')) || 0) - (Number(b.replace(/\D+/g, '')) || 0));
    for (const k of keys) if (ok(ro[k])) return i.nameOf(ro[k]);
  }
  return i.nameOf(0);
};

// ---- 2次の追従(臨界減衰のばね・慣性MUST) ----
export interface SpringState { x: number; v: number }
/** 描画側の追従の時定数(秒)。 */
export const ROAMING_SPRING_TAU_S = 1.0;
/** 種類ごとの時定数(秒)。亡霊=じわっと 1.4・湖=0.8(クリエイティブ監査)。宇宙飛行群・拳鬼は基準の 1.0(描画のばねは持たない=通信の発火だけ)。 */
export const ROAMING_FOLLOW_TAU_S: Readonly<Record<RoamingKind, number>> = { wraith: 1.4, lake: 0.8, astro: ROAMING_SPRING_TAU_S, brawler: ROAMING_SPRING_TAU_S };
/**
 * 臨界減衰のばねを dt 秒進める(目標が一定の間の厳密解=dt が大きくても暴れない)。
 * 動き出しも止まり際も速度0から滑らか。tau を切り替えても位置と速度は引き継ぐ。
 */
export const stepCriticalSpring = (s: SpringState, target: number, dtSec: number, tauSec: number): SpringState => {
  if (!(dtSec > 0)) return { x: s.x, v: s.v };
  const w = 1 / Math.max(1e-3, tauSec);
  const e0 = s.x - target;
  const k = s.v + w * e0;
  const ex = Math.exp(-w * dtSec);
  return { x: target + (e0 + k * dtSec) * ex, v: (s.v - w * k * dtSec) * ex };
};

/** シミュ側の追従後の気配(通信の発火用・ゲーム時計で進む=ポーズ中は止まる)。描画のばねは pixiScene が別に持つ。 */
const follow: Record<RoamingKind, SpringState> = { wraith: { x: 0, v: 0 }, lake: { x: 0, v: 0 }, astro: { x: 0, v: 0 }, brawler: { x: 0, v: 0 } };
let followLastGt: number | null = null;
/** 追従後の気配をゲーム時刻 gameTimeMs まで進める(毎フレーム・時計が戻ったら進めない)。 */
export const stepRoamingFollow = (gameTimeMs: number): void => {
  const dt = followLastGt === null ? 0 : Math.min(0.1, Math.max(0, (gameTimeMs - followLastGt) / 1000));
  followLastGt = gameTimeMs;
  if (!(dt > 0)) return;
  for (const k of ROAMING_KINDS) follow[k] = stepCriticalSpring(follow[k], getRoamingPresence(k), dt, ROAMING_FOLLOW_TAU_S[k]);
};
export const getRoamingFollow = (kind: RoamingKind): number => Math.max(0, Math.min(1, follow[kind].x));

// ---- 亡霊の暗さ(§2-1) ----
/**
 * 暗さの目標: 1 − 0.5 × max(交戦?1:0, pf × 0.5)=交戦の手前までに半分(0.75)まで・交戦で今と同じ0.5。
 * pf=2次のばねで追従した presence(暗さ側は今の1次の寄せのまま=二重に掛けない)。
 */
export const wraithDarkTarget = (battle: boolean, pf: number): number =>
  1 - 0.5 * Math.max(battle ? 1 : 0, Math.max(0, Math.min(1, pf)) * 0.5);

// ---- 湖の気配の雨(§2-2 c/d) ----
/**
 * この出撃で気配の雨を回すか。湖が出ていない出撃(lakeExists=false)では何もしない。
 * lakeExists は store の湖(干上がり切った後も状態は残る=降っている粒はその場で消さない)。
 */
export const presenceRainOn = (lakeExists: boolean, p: number, m: number): boolean => lakeExists && (p > 0 || m > 0);
const smooth = (e0: number, e1: number, x: number): number => {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
};
/** 雨の量に使う気配(みぞれの帯: p=0.6 で本降り)。 */
export const presenceRainP = (p: number): number => smooth(0, 0.6, p);
/** 渦の強さの効き(直線でなく m² 寄り=盛りで跳ねる)。 */
export const maelRainK = (m: number): number => { const k = Math.max(0, Math.min(1, m)); return k * k; };
/** 雪の出撃では雪原の上で読めるよう、気配の雨の上限を本降りの1.5倍まで上げる。 */
export const SNOW_PRESENCE_RAIN_MUL = 1.5;
/**
 * 雨の強さ = RAIN_INTENSITY_HIGH_MIN × (rainP × (雪なら1.5) + 1.5 × m²)。p=追従後の気配(0..1)、m=メイルシュトロームの強さ(既存の曲線のまま)。
 */
export const presenceRainLevel = (p: number, m = 0, snow = false): number =>
  RAIN_INTENSITY_HIGH_MIN * (presenceRainP(p) * (snow ? SNOW_PRESENCE_RAIN_MUL : 1) + 1.5 * maelRainK(m));
/** 雨の量の息(既存の風の息 rainGust で ±25%=波のように来る)。 */
export const RAIN_BREATH_AMP = 0.25;
export const rainBreath = (nowMs: number): number => 1 + RAIN_BREATH_AMP * Math.max(-1, Math.min(1, (rainGust(nowMs) - 1) / 0.48));
/** この出撃の天候が既に雨の時は、予定表の強さと気配の強さの大きい方(足し算しない)。 */
export const combineRainLevel = (scheduled: number, presence: number): number => Math.max(scheduled, presence);
/** 雪の量の倍率(みぞれの帯: p=0.4 から減り始め p=1 で0・離れれば戻る)。 */
export const presenceSnowK = (p: number): number => 1 - smooth(0.4, 1, p);

// ---- 雪の消え方(粒ごとのしきい値・クリエイティブ監査) ----
/** 粒ごとに固定のしきい値(番号と層から作る・開区間 0..1)。snowK がこれを下回った粒だけ消える=数が減り、残る粒はくっきり。 */
export const snowMoteThreshold = (index: number, salt = 0): number => {
  const x = Math.sin((index + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  const f = x - Math.floor(x);
  return 0.001 + 0.998 * f;
};
/** 1粒の濃さの進み(0..1)を on へ向けて dtSec 進める(約0.5秒で行き切る)。 */
export const SNOW_MOTE_FADE_S = 0.5;
export const stepSnowMoteFade = (f: number, on: boolean, dtSec: number): number =>
  Math.max(0, Math.min(1, f + (on ? 1 : -1) * Math.max(0, dtSec) / SNOW_MOTE_FADE_S));
/** 濃さの倍率(加減速つき)。 */
export const snowMoteAlpha = (f: number): number => { const t = Math.max(0, Math.min(1, f)); return t * t * (3 - 2 * t); };

/** メイルシュトロームの激しい雨(m=渦の強さ)。上限・1フレームに生む数・落下の速さ・線の長さ・斜めの倍率。 */
export interface MaelRainBoost { maxDrops: number; perFrame: number; fallMul: number; lenMul: number; slantMul: number }
export const MAEL_RAIN_EXTRA_DROPS = 200;
export const MAEL_RAIN_EXTRA_PER_FRAME = 8;
export const maelRainBoost = (m: number): MaelRainBoost => {
  const k = maelRainK(m);
  return {
    maxDrops: Math.round(RAIN_MAX + MAEL_RAIN_EXTRA_DROPS * k),
    perFrame: Math.round(RAIN_SPAWN_PER_FRAME + MAEL_RAIN_EXTRA_PER_FRAME * k),
    fallMul: 1 + 0.5 * k,
    // 長さ: 速いほど伸びる(流れの長さは速さに比例=落下と同じ倍率)。★設計書に数値なし=仮。
    lenMul: 1 + 0.5 * k,
    slantMul: 1 + k,
  };
};
/** メイルシュトロームの間の画面の暗い薄膜(紺灰)。 */
export const MAEL_VEIL_ALPHA_MAX = 0.18;
export const MAEL_VEIL_COLOR = 0x1c2433;
export const maelVeilAlpha = (m: number): number => MAEL_VEIL_ALPHA_MAX * Math.max(0, Math.min(1, m));
