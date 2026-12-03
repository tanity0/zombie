// FEEL_LAB — 手触り実験室の「その場の状態」(1ランぶん・端末に残さない)。
// 書き手: store の damagePlayer(被弾の通し番号=こもり)・utils/feelLabTick(当たりの観測)。
// 読み手: pixi/feelLabOverlay(連続ヒットの数字)。描画は読むだけ。
// (音程の梯子・来た向きの赤い縁・低体力の色抜けは本編へ採用=utils/hitFeelRuntime・pixi/hitFeelOverlay が実験室でもそのまま効く。)
// PixiJS・音には依存しない(store からも import されるため。音は feelLabTick が鳴らす)。
import { isFeelLabRun } from './bossPractice';
import { COMBO_INIT, type ComboState, feelLastHitProtect, shrinkHurtbox, FEEL_MELEE_REACH_K } from './feelLab';

export { isFeelLabRun };

export interface FeelLabRuntime {
  /** 被弾: 時刻(Date.now)・プレイヤー→攻撃元の向き・通し番号(tick がローパスを1回だけ鳴らす)。赤い縁は本編の hitFeelRuntime が持つ。 */
  hurtAt: number; hurtDirX: number; hurtDirY: number; hurtSeq: number;
  /** 最後の一撃の保護を使った時刻(Date.now)。 */
  lastSaveAt: number;
  combo: ComboState;
  /** 連続ヒットの段と、段が上がった時刻(Date.now)。 */
  comboTier: number; comboTierAt: number;
  // ---- カメラワーク C 傾き(utils/feelLabCamera・書き手=feelLabTick / 読み手=pixi/feelLabOverlay の feelLabRollTheta)。時刻は Date.now。 ----
  // (A 漂い/B 見せ場/D ピント送りは本編へ採用=utils/battleCameraTick の battleCam。)
  /** C. 傾き: 始めた時刻・向き(±1)。 */
  rollAt: number; rollSign: 1 | -1;
  /** E. 一時停止の「城のボス1を呼ぶ」の依頼(tick が次のフレームで1体だけ出す)。 */
  bossCallReq: boolean;
}

const fresh = (): FeelLabRuntime => ({
  hurtAt: -Infinity, hurtDirX: 0, hurtDirY: 0, hurtSeq: 0,
  lastSaveAt: -Infinity,
  combo: COMBO_INIT, comboTier: 0, comboTierAt: -Infinity,
  rollAt: -Infinity, rollSign: 1,
  bossCallReq: false,
});

export const feelLab: FeelLabRuntime = fresh();
export const resetFeelLabRuntime = (): void => { Object.assign(feelLab, fresh()); };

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

/** E: 一時停止のボタンから(実験室の外は何もしない)。 */
export const requestFeelLabBoss = (): void => { if (isFeelLabRun()) feelLab.bossCallReq = true; };
