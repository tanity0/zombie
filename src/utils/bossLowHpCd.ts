// ★ボス級の「体力が半分を切ったら行動のクールダウンを7割に」(社長指示2026-11-30
// 「ボス全体的に、HPが半分を切ると、行動のクールダウンを7割に。(つまりアクティブになる)」)。
//
// 掛ける所: 技と技の間の待ち(次の行動まで)と、技ごとの CD(`xxxReadyAt = now + cdMs`)。
// 掛けない所: 溜め・予告の長さ・硬直(recover)・BOSS_RECOVER_FLOOR_MS(予告の掟と公平さのため)・雑魚。
// 対象の型は `usesBossCrit`(= isBossType から強個体のパンプキン/研究所ゾンビ3を除いた「本当のボス」)。
// クリ窓の CD2倍(bossCritCdMult)とは掛け算で重なる(呼び手が両方を掛ける)。
import type { Enemy } from '../types/game';
import { usesBossCrit } from './enemyUtils';

export const BOSS_LOW_HP_FRAC = 0.5;
export const BOSS_LOW_HP_CD_MULT = 0.7;

/** ボス級で体力が最大の50%**未満**なら0.7、それ以外(雑魚・強個体・50%以上)は1。 */
export const bossLowHpCdMult = (enemy: Pick<Enemy, 'type' | 'health' | 'maxHealth'>): number =>
  usesBossCrit(enemy.type) && enemy.maxHealth > 0 && enemy.health / enemy.maxHealth < BOSS_LOW_HP_FRAC
    ? BOSS_LOW_HP_CD_MULT : 1;

/**
 * 体力が半分を跨いで CD7割に入った瞬間か(クリエイティブ監査2026-11-30: 跨いだ瞬間に既存のフェーズの点滅と同じ合図を出す)。
 * `prevOn` = 前のフレームで7割が効いていたか(敵の欄 `bossLowHpCdOn`)。回復して戻った時は合図を出さない(印だけ戻す)。
 */
export const bossLowHpCrossing = (
  prevOn: boolean | undefined, enemy: Pick<Enemy, 'type' | 'health' | 'maxHealth'>,
): { on: boolean; crossed: boolean } => {
  const on = bossLowHpCdMult(enemy) < 1;
  return { on, crossed: on && !prevOn };
};

/** 技と技の間の待ちが明ける時刻(体力半分未満のボス級は base×0.7)。城ボスの3か所(gameStore)が読む。 */
export const bossNeutralUntil = (enemy: Pick<Enemy, 'type' | 'health' | 'maxHealth'>, gameTime: number, baseMs: number): number =>
  gameTime + baseMs * bossLowHpCdMult(enemy);
