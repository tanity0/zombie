// ボスメーカー/DPSシミュレーションの「ボスを1体出す」経路(useGameLoop のボスメーカーの出現ブロック)の最大体力。
//
// ★本編の出現と**同じ式を1回だけ**通す(research/DPS_SIM_PLAN.md「直すもの 2」)。旧実装はフィルが
//   「フィルの台帳の上書き」と「天使の係数」の両方の枝に入り、ステージ係数が2回掛かっていた
//   (ボスメーカー=計測路では係数が1.0なので見えず、DPSシミュレーションでだけ表に出た)。
// 本編の出現の作り方(どれも stageBossDiffMults().hp を1回):
//  - 城ボス(giantbat)= 台帳(そのステージ)× 係数。ステージ7(グレン)の形態1だけ、さらに ×GLEN_FORM1_HP_MULT。
//  - フィル(phillboss)= 台帳(stage-ex1)× 係数。
//  - 賞金首 = bountyMaxHealth(区域, 時刻)× 係数(区域と時刻は呼び手が渡す=bountyBaseHp)。
//  - 天使・裏ボス・偶像 = 型の既定の体力 × 係数。
//  - それ以外 = 型の既定の体力のまま。
// 依存は台帳と型の判定だけ(store・描画を読まない)。
import { stageBossHealthFor } from '../config/bossHealth';
import { GLEN_FORM1_HP_MULT } from './glenChain';
import { isGate2AngelBoss, isBountyType } from './enemyUtils';
import { isHiddenControllerBoss } from './hiddenBossPlayback';
import type { EnemyType } from '../types/game';

export interface MakerBossHpInput {
  type: string;
  /** spawnEnemyAt が付けた型の既定の体力。 */
  spawnedHealth: number;
  /** 出ているステージ(城ボスの台帳・グレンの判定)。 */
  stageId: string;
  /** stageBossDiffMults().hp(計測路=ボスメーカーでは 1.0)。 */
  hpMult: number;
  /** グレンの第二形態で出すか。 */
  glenForm2: boolean;
  /** 賞金首だけ: bountyMaxHealth(区域, 時刻)。賞金首以外は null。 */
  bountyBaseHp: number | null;
}

export const makerBossMaxHealth = (i: MakerBossHpInput): number => {
  const t = i.type as EnemyType;
  if (t === 'phillboss') return Math.round(stageBossHealthFor('stage-ex1') * i.hpMult);
  if (isBountyType(t)) return Math.round((i.bountyBaseHp ?? i.spawnedHealth) * i.hpMult);
  if (t === 'giantbat') {
    const h = Math.round(stageBossHealthFor(i.stageId) * i.hpMult);
    return i.stageId === 'stage-7' && !i.glenForm2 ? Math.round(h * GLEN_FORM1_HP_MULT) : h;
  }
  if (isGate2AngelBoss(t) || isHiddenControllerBoss(t) || t === 'idol') return Math.round(i.spawnedHealth * i.hpMult);
  return i.spawnedHealth;
};
