// 武器の技「ヘッドショット」の命中の演出(社長指示2026-12-05「ヘッドショットは敵にズームと世界ストップとフラッシュ演出で」)。
// 弾(tag 'hs'・Projectile.headshotStage=溜めの段1〜3)が敵に当たった瞬間に、既存の仕組みだけで:
//   1. 敵へ寄る   = store.triggerZoom(寄り先=当たった敵・演目 'counter'=刀の技の寄りと同じ。ばねで入り→保ち→戻る)
//   2. 世界ストップ = store.triggerHitstop(全体停止。重なったら長い方)
//   3. 閃光       = store.spawnGlow(当たった敵に白い光・投影影なし)+ 段3だけ store.spawnFlash(画面全体を一瞬白く)
// 1発(=1回の発射の shotId)につき1回だけ。貫通で何体に当たっても最初の1体だけ。スローモーションは使わない(CLAUDE.md の禁則)。
// 判定・ダメージ・座標は1つも変えない(足すのは描画のズーム・全体停止・光だけ)。
import { useGameStore } from '../store/gameStore';
import type { Projectile } from '../types/game';
import { GLOW_R_M, GLOW_R_L, GLOW_R_XL } from './glowTiers';

export type HeadshotImpactStage = 1 | 2 | 3;
export interface HeadshotImpactSpec {
  /** 全体停止の長さ(ms)。 */
  stopMs: number;
  /** 寄りの深さ(triggerZoom の mag)・全体の長さ・最大を保つ長さ(ms・実時間)。 */
  zoomMag: number;
  zoomMs: number;
  zoomHoldMs: number;
  /** 敵に重ねる白い光の半径と長さ。 */
  glowR: number;
  glowMs: number;
  /** 画面全体の白い閃光(段3だけ)。null=出さない。 */
  screenFlash: { color: string; ms: number } | null;
}

/** 段ごとの表(叩き台・実機で絞る)。段が上がるほど深く・長く。 */
export const HEADSHOT_IMPACT: Readonly<Record<HeadshotImpactStage, HeadshotImpactSpec>> = {
  1: { stopMs: 120, zoomMag: 0.14, zoomMs: 320, zoomHoldMs: 70, glowR: GLOW_R_M, glowMs: 180, screenFlash: null },
  2: { stopMs: 180, zoomMag: 0.2, zoomMs: 420, zoomHoldMs: 130, glowR: GLOW_R_L, glowMs: 240, screenFlash: null },
  3: { stopMs: 260, zoomMag: 0.3, zoomMs: 560, zoomHoldMs: 220, glowR: GLOW_R_XL, glowMs: 320, screenFlash: { color: 'rgba(255,255,255,0.72)', ms: 200 } },
};

/** 段の正規化(範囲外は 1〜3 へ丸める)。 */
export const headshotImpactStageOf = (stage: number): HeadshotImpactStage =>
  (stage >= 3 ? 3 : stage >= 2 ? 2 : 1);

export const headshotImpactSpec = (stage: number): HeadshotImpactSpec => HEADSHOT_IMPACT[headshotImpactStageOf(stage)];

/** 1回の発射を束ねる鍵(散弾でも貫通でも同じ発射は1つ)。 */
export const headshotImpactKey = (p: Pick<Projectile, 'shotId' | 'id'>): string => p.shotId ?? p.id;

/** 既に演出を出した発射の鍵(古いものから捨てる=際限なく増えない)。 */
const fired = new Set<string>();
const FIRED_CAP = 32;

/** この発射でまだ出していなければ記録して true(純関数ではないが状態は上の Set だけ)。 */
export const headshotImpactClaim = (key: string): boolean => {
  if (fired.has(key)) return false;
  fired.add(key);
  if (fired.size > FIRED_CAP) { const first = fired.values().next().value; if (first !== undefined) fired.delete(first); }
  return true;
};

/** テスト・ランの切り替え用。 */
export const resetHeadshotImpact = (): void => { fired.clear(); };

/**
 * ヘッドショットの弾が敵に当たった時に命中側(useGameLoop)から呼ぶ。headshotStage を持たない弾では何もしない。
 * (x, y)=当たった敵の中心(世界座標)。出したら true。
 */
export const headshotImpactOnHit = (projectile: Pick<Projectile, 'shotId' | 'id' | 'headshotStage'> | undefined, x: number, y: number): boolean => {
  if (!projectile?.headshotStage) return false;
  if (!headshotImpactClaim(headshotImpactKey(projectile))) return false;
  const spec = headshotImpactSpec(projectile.headshotStage);
  const st = useGameStore.getState();
  st.triggerHitstop(spec.stopMs);
  st.triggerZoom(spec.zoomMag, spec.zoomMs, spec.zoomHoldMs, x, y, 'counter');
  st.spawnGlow(x, y, spec.glowR, 'rgba(255,255,255,', spec.glowMs, true);
  if (spec.screenFlash) st.spawnFlash(spec.screenFlash.color, spec.screenFlash.ms);
  return true;
};
