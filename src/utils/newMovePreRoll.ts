// ★今日足したボスの新技を「ばらけて出す」先振り(社長指示2026-11-30「敵全体的に今回追加した新技があまり出てこない。ちゃんとバラして」)。
//
// 対象(7体・どれも同じこの1本を通る): スカジ=氷の連射 / 偶像=飛び込みの台本 / ヨルムンガンド=潜行 / ウリ=炎輪 /
// スリエル=四重の金環 / ミゲル=剣雨十字 / ジブリール=三位の槍。
//
// 規則:
//   ①出せる時(CD明け+体力・距離・炎などの条件を満たす)は、普段の抽選より**先に** NEW_MOVE_PRE_ROLL_CHANCE で新技を選ぶ。
//     外れたら普段の抽選(新技は抜いた山)。直前の技が同じ新技なら先に振らない(連発しない)。
//   ②新技が最後に出てから(戦いが始まってから) NEW_MOVE_FORCE_AFTER_MS 以上出ていなくて、出せるなら**必ず**選ぶ。
//     体力などの条件で出せない間は数えない(出せるようになった時から数える=newMoveHistory)。
// 台本の続き(キュー)との関係(対象を限った書き方):
//   - 天使4体(chooseScriptMove の fallback)・偶像(chase の抽選=台本の続きが空の時だけ)は、続きが残っている時はここへ来ない。
//   - ヨルムンガンド/スカジは、続きは硬直明け(hiddenRecoverAdvance)とカウンター後の再開(bossScriptResume)が出す。chase の抽選は
//     hiddenHesRoll が「キュー残りでも抽選する(ためらいだけ入れない)」作りを前提にしており、ここもその抽選の中で呼ばれる
//     (選んだ技の台本でキューを書き直す=従来どおり)。
// レンダラ非依存・store非依存の純関数。

/** 出せる時に先に振る確率。 */
export const NEW_MOVE_PRE_ROLL_CHANCE = 0.5;
/** これ以上出ていなければ次の抽選で必ず選ぶ(ms)。 */
export const NEW_MOVE_FORCE_AFTER_MS = 18000;

export interface NewMovePreRollArgs {
  /** いま新技を出せるか(CD明け+体力・距離などの条件)。 */
  ready: boolean;
  /** 直前の技が同じ新技だったか。 */
  lastWasSame: boolean;
  /** 新技が最後に出てから(または出せるようになってから)の経過ms。 */
  sinceLastUseMs: number;
  rand?: () => number;
}

/** 18秒の「必ず」に当たるか(乱数を引かない)。 */
export const newMoveForced = (ready: boolean, sinceLastUseMs: number): boolean =>
  ready && sinceLastUseMs >= NEW_MOVE_FORCE_AFTER_MS;

/** 新技を先に選ぶか。true=新技を出す / false=普段の抽選(新技抜き)へ。乱数は「必ず」でない時だけ1回引く。 */
export const newMovePreRoll = ({ ready, lastWasSame, sinceLastUseMs, rand = Math.random }: NewMovePreRollArgs): boolean => {
  if (!ready) return false;
  if (newMoveForced(ready, sinceLastUseMs)) return true;
  if (lastWasSame) return false;
  return rand() < NEW_MOVE_PRE_ROLL_CHANCE;
};

/** 各ボスの選ぶ関数へ渡す履歴(省略=直前は別の技・経過0)。 */
export interface NewMoveHistory {
  lastWasSame: boolean;
  sinceLastUseMs: number;
}
export const NEW_MOVE_HISTORY_NONE: NewMoveHistory = { lastWasSame: false, sinceLastUseMs: 0 };

/**
 * 抽選の時点の履歴と、数え始めの時刻。
 * `sinceAt`=数え始め(未設定=戦いの始まり / 体力などで出せない間=今に張り付く=数えない)。呼び手は `sinceAt` を書き戻す。
 * 新技を始めた時は呼び手が `sinceAt = now`・`wasLast = true`、ほかの技を始めた時は `wasLast = false` を書く。
 */
export const newMoveHistory = (
  sinceAt: number | undefined, wasLast: boolean | undefined, unlocked: boolean, now: number,
): { sinceAt: number; history: NewMoveHistory } => {
  const at = sinceAt === undefined || !unlocked ? now : sinceAt;
  return { sinceAt: at, history: { lastWasSame: wasLast === true, sinceLastUseMs: now - at } };
};
