// 出撃時に焼く「武器の技」「武器スキル」の解放の決め方(research/WEAPON_TECHNIQUES.md §1 / research/WEAPON_SKILLS.md §2)。
// gameStore の出撃時の焼き込みから呼ぶ純関数(store・PixiJS に依存しない)。
//  - 'all'     : 全部の銃の技・スキルを解放。DEV の ?wskill=all、または弱点実験室の出撃(社長指示: 弱点実験室では武器の技を常に使えるように)。
//  - 'mastery' : 熟練度の段階どおり。本編と、変異体対策室の練習(練習の枠がある出撃=案山子・賞金首・変異体など)。
//                社長「熟練度は本番でも一緒だけど?」=練習でも自分の熟練度どおりに技・スキルを使う。
//  - 'none'    : 空。それ以外の熟練度を無視する出撃(ボット・ボスメーカー・ガントレット・チュートリアル・ベンチ・
//                練習の枠の無いストーリー以外の出撃)と DPS 計測。
// ★熟練度の加算・記録(masteryIgnored)は変えない。ここが決めるのは焼く表だけ。
import { WEAKNESS_LAB_SLOT_KEY } from './bossPractice';

export type RunWeaponUnlockMode = 'all' | 'none' | 'mastery';

export interface RunWeaponUnlockCtx {
  /** DEV の ?wskill=all。 */
  wskillAll: boolean;
  /** いま出撃している練習の枠のキー(練習でなければ null)。 */
  practiceSlotKey: string | null | undefined;
  /** 熟練度を無視する出撃か(masteryIgnoredRun の結果)。 */
  masteryIgnored: boolean;
  /** DPS シミュレーションの出撃か。 */
  sim: boolean;
  /** 計測・開発の出撃か(ボット・ボスメーカー・ガントレット・チュートリアル・ベンチ)。練習の枠があっても熟練度どおりにしない。 */
  measurement: boolean;
}

export const isWeaknessLabSlotKey = (slotKey: string | null | undefined): boolean => slotKey === WEAKNESS_LAB_SLOT_KEY;

export const runWeaponUnlockMode = (c: RunWeaponUnlockCtx): RunWeaponUnlockMode => {
  if (c.wskillAll || isWeaknessLabSlotKey(c.practiceSlotKey)) return 'all';
  if (c.sim || c.measurement) return 'none';
  if (c.practiceSlotKey) return 'mastery'; // 変異体対策室の練習=本番と同じ熟練度どおり
  if (c.masteryIgnored) return 'none';
  return 'mastery';
};
