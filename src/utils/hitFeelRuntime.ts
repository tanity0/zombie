// 手触り(本編・utils/hitFeel.ts)の「その場の状態」(1ランぶん・端末に残さない)。
// 書き手: store の damagePlayer(被弾の向き・最後の一撃の保護)/ store の damageEnemy と近接3経路(本人の主武器・カウンターの当たりの印)/
//         useGameLoop の拾得SE(音程の梯子)/ utils/hitFeelTick(印の消費)。
// 読み手: pixi/hitFeelOverlay(赤い縁)・utils/hitFeelTick(全体停止・ダック)。描画は読むだけ。
// PixiJS・音には依存しない(store からも import されるため。音は hitFeelTick が鳴らす)。
import { advancePitchLadder, PITCH_LADDER_INIT, type PitchLadderState, lastHitProtect, lastHitProtectAllowed, anyBossClassAlive } from './hitFeel';
import { isPracticeRun, isNoProgressRun, isBossTestOrPracticeRun } from './bossPractice';
import { isBossMakerRun } from './bossTest';
import { isGauntletRun } from './gauntletMode';
import type { EnemyType } from '../types/game';

export interface HitFeelRuntime {
  /** 被弾: 時刻(Date.now)・プレイヤー→攻撃元の向き。 */
  hurtAt: number; hurtDirX: number; hurtDirY: number;
  /** 最後の一撃の保護を使った時刻(Date.now)。 */
  lastSaveAt: number;
  pitch: PitchLadderState;
}

const fresh = (): HitFeelRuntime => ({ hurtAt: -Infinity, hurtDirX: 0, hurtDirY: 0, lastSaveAt: -Infinity, pitch: PITCH_LADDER_INIT });

export const hitFeel: HitFeelRuntime = fresh();
export const resetHitFeelRuntime = (): void => { Object.assign(hitFeel, fresh()); primaryHitMarks.clear(); };

/** 拾得SEの再生速度(音程の梯子を1段進める)。 */
export const hitFeelPickupRate = (now: number): number => {
  const r = advancePitchLadder(hitFeel.pitch, now);
  hitFeel.pitch = r.state;
  return r.rate;
};

/** 被弾を記録する(赤い縁の向き)。fromX/Y=攻撃元(無ければ向き無し=全辺を薄く)。 */
export const hitFeelNoteHurt = (px: number, py: number, fromX: number | undefined, fromY: number | undefined, now: number): void => {
  hitFeel.hurtAt = now;
  hitFeel.hurtDirX = fromX !== undefined ? fromX - px : 0;
  hitFeel.hurtDirY = fromY !== undefined ? fromY - py : 0;
};

/** 今のランと戦況で、最後の一撃の保護が効くか(ストーリー本編の通常戦だけ)。 */
export const hitFeelLastHitAllowed = (
  enemies: readonly { type: EnemyType; colorTier?: string; isNamed?: boolean; health: number; corpseUntil?: number }[],
  bossFightNow: boolean,
): boolean => lastHitProtectAllowed({
  practice: isPracticeRun(), noProgress: isNoProgressRun(), bossTest: isBossTestOrPracticeRun(),
  bossMaker: isBossMakerRun(), gauntlet: isGauntletRun(),
  bossEngaged: bossFightNow || anyBossClassAlive(enemies),
});

/** 受けるダメージ(保護が効かない時はそのまま)。 */
export const hitFeelIncomingDamage = (amount: number, hp: number, maxHp: number, now: number, allowed: boolean): number => {
  if (!allowed) return amount;
  const r = lastHitProtect(amount, hp, maxHp, now, hitFeel.lastSaveAt);
  if (r.saved) hitFeel.lastSaveAt = now;
  return r.amount;
};

// ---- 全体停止・ダックの対象になる当たりの印 ----------------------------------------------------------------
// 本人の主武器(近接3経路・直接の銃)とカウンターの当たりだけに印を付ける。サブウェポン・爆発・持続・召喚・仲間の当たりには付けない
// (CLAUDE.md スローモーション/サブウェポンの禁則。判定は連続撃破のスローの許可=registerPlayerKills の allowSlow と同じ線)。
// hitFeelTick が敵の lastHit / 死の変化を見た時に、この印がある当たりだけを段へ分ける。
// gun=銃の当たり(重い当たりの全体停止から外す。とどめ・ダックは残す=utils/hitFeel.mainStopKind)。
export interface PrimaryHitMark { at: number; counter: boolean; gun: boolean }
export const primaryHitMarks = new Map<string, PrimaryHitMark>();
/** 当たりの印を付ける(同じ敵に同じフレームでカウンターと通常が重なったらカウンターを残す。銃と銃以外が重なったら銃以外を残す)。 */
export const markPrimaryHit = (enemyId: string, counter = false, now = Date.now(), gun = false): void => {
  const cur = primaryHitMarks.get(enemyId);
  const same = cur !== undefined && now - cur.at < 50;
  primaryHitMarks.set(enemyId, {
    at: now,
    counter: counter || (same && cur.counter),
    gun: gun && (!same || cur.gun),
  });
};
