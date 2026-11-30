// 深層域のセピア(退色グレード)を「裏ボスと戦闘中」は掛けない判定(社長指示「裏ボスと戦闘中は深層域でもセピアやめる」)。
//
// 掟: ここは判定するだけの純関数。描画(pixiScene.syncDeepZoneGrade)は結果を読んで、深層セピアの目標値を 0 にするだけ
// (フェードは既存の約1秒をそのまま使う=パッと切り替えない)。紅き夜の血赤・ゲートの凍結・ゲート2未クリアの強制OFFは
// 描画側の既存の分岐のまま触らない。
import type { Enemy, EnemyType } from '../types/game';
import { bossEngagementDistancePx } from './bossEngagement';
import { isHiddenControllerBoss } from './hiddenBossPlayback';

/** 「裏ボス」= 裏ボスコントローラが動かす4体(ミーミル/ヨルムンガンド/スカディ/トール)+ 偶像(idol)。 */
export const isUraBossForSepia = (type: EnemyType): boolean =>
  isHiddenControllerBoss(type) || type === 'idol';

/**
 * いま裏ボスと戦闘中か。store の `bossFightNow`(=ボス交戦中・ズーム/湧き/施設ロックが使う既存の旗)が立っていて、
 * かつ起きている(dormant でない)裏ボスが交戦距離(抜けの側=交戦中のしきい値)の内に居ること。
 * 交戦中の旗は他のボス(城ボス・賞金首等)でも立つので、裏ボスがその相手かを距離で確かめる。
 */
export const uraBossFightNow = (
  enemies: readonly Pick<Enemy, 'type' | 'x' | 'y' | 'width' | 'height' | 'dormant' | 'isStoryBoss'>[],
  playerCx: number, playerCy: number, bossFightNow: boolean,
): boolean => {
  if (!bossFightNow) return false;
  return enemies.some(e => {
    if (!isUraBossForSepia(e.type) || e.dormant === true) return false;
    const limit = bossEngagementDistancePx(e.type, true, e.isStoryBoss === true);
    return Math.hypot((e.x + e.width / 2) - playerCx, (e.y + e.height / 2) - playerCy) <= limit;
  });
};

/** 深層セピアに掛ける係数(1=そのまま / 0=色が戻る)。裏ボス戦の間だけ 0、それ以外は隠しPOIの係数のまま。 */
export const deepSepiaMult = (secretMult: number, uraFight: boolean): number => (uraFight ? 0 : secretMult);
