// FEEL_LAB — 手触り実験室の「その場の状態」(1ランぶん・端末に残さない)。
// 書き手: store の damagePlayer(被弾の向き)・useGameLoop の拾得SE(音程の梯子)・utils/feelLabTick(当たりの観測)。
// 読み手: pixi/feelLabOverlay(赤い縁・連続ヒットの数字)。描画は読むだけ。
// PixiJS・音には依存しない(store からも import されるため。音は feelLabTick が鳴らす)。
import { isFeelLabRun } from './bossPractice';
import {
  advancePitchLadder, PITCH_LADDER_INIT, type PitchLadderState, COMBO_INIT, type ComboState,
  feelLastHitProtect, shrinkHurtbox, FEEL_MELEE_REACH_K,
} from './feelLab';

export { isFeelLabRun };

export interface FeelLabRuntime {
  /** 被弾: 時刻(Date.now)・プレイヤー→攻撃元の向き・通し番号(tick がローパスを1回だけ鳴らす)。 */
  hurtAt: number; hurtDirX: number; hurtDirY: number; hurtSeq: number;
  /** 最後の一撃の保護を使った時刻(Date.now)。 */
  lastSaveAt: number;
  pitch: PitchLadderState;
  combo: ComboState;
  /** 連続ヒットの段と、段が上がった時刻(Date.now)。 */
  comboTier: number; comboTierAt: number;
}

const fresh = (): FeelLabRuntime => ({
  hurtAt: -Infinity, hurtDirX: 0, hurtDirY: 0, hurtSeq: 0,
  lastSaveAt: -Infinity,
  pitch: PITCH_LADDER_INIT, combo: COMBO_INIT, comboTier: 0, comboTierAt: -Infinity,
});

export const feelLab: FeelLabRuntime = fresh();
export const resetFeelLabRuntime = (): void => { Object.assign(feelLab, fresh()); };

/** 拾得SEの再生速度。実験室の外は常に 1(状態も動かさない)。 */
export const feelLabPickupRate = (now: number): number => {
  if (!isFeelLabRun()) return 1;
  const r = advancePitchLadder(feelLab.pitch, now);
  feelLab.pitch = r.state;
  return r.rate;
};

/** 近接の届く距離の倍率(実験室の外は 1)。 */
export const feelLabMeleeMul = (): number => (isFeelLabRun() ? FEEL_MELEE_REACH_K : 1);

/** 敵の攻撃を受ける体の四角(実験室では足元据え置きで 80%。外では同じ物をそのまま返す)。 */
export const feelLabHurtPlayer = <P extends { x: number; y: number; width: number; height: number }>(p: P): P =>
  (isFeelLabRun() ? shrinkHurtbox(p) : p);

/** 受けるダメージ(実験室の外はそのまま)。 */
export const feelLabIncomingDamage = (amount: number, hp: number, maxHp: number, now: number): number => {
  if (!isFeelLabRun()) return amount;
  const r = feelLastHitProtect(amount, hp, maxHp, now, feelLab.lastSaveAt);
  if (r.saved) feelLab.lastSaveAt = now;
  return r.amount;
};

/** 被弾を記録する(実験室の外は何もしない)。fromX/Y=攻撃元(無ければ向き無し=全辺を薄く)。 */
export const feelLabNoteHurt = (px: number, py: number, fromX: number | undefined, fromY: number | undefined, now: number): void => {
  if (!isFeelLabRun()) return;
  feelLab.hurtAt = now;
  feelLab.hurtDirX = fromX !== undefined ? fromX - px : 0;
  feelLab.hurtDirY = fromY !== undefined ? fromY - py : 0;
  feelLab.hurtSeq++;
};
