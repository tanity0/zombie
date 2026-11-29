// 訓練(M0)のチュートリアルの**発火条件**。本文は `src/data/tutorials.ts` の台帳。
//
// **M0は「ずっとチュートリアルが出る」ステージ**(社長指示v0.25.2266)。
// M2の2件(phill/scout)が「端末で1度だけ」なのに合わせて既読で止めるようにしたのは**取り違え**で、
// v0.25.2264で入れた既読ゲートは撤回した。M0では**出撃ごとに1回**必ず出す。
//  - 「出撃ごとに1回」の記憶は store の `tutorialPopupShown`(resetGameでリセット)を使う。
//    端末記憶(zombie:tutorialsSeen)は**見ない**。
//  - ただし表示時に既読の記録自体は書く(資料室の「操作記録」に載せるため)。これは showTutorialOnce 側の仕事。

import type { TutorialId } from '../data/tutorials';

export interface M0TutorialGate {
  shownThisRun: boolean; // この出撃で既に出したか(store の tutorialPopupShown)
  popupOpen: boolean;    // 別のポップアップが出ている(重ねない)
  menuOpen: boolean;     // ショップ/強化メニュー等が開いている(裏で出さない)
  gameTimeMs: number;
}

// 出すまでの待ち(ms)。開幕の登場演出とぶつけないための間。
export const M0_MOVE_TUTORIAL_AT_MS = 1200;

export const shouldShowMoveTutorial = (gate: M0TutorialGate): boolean =>
  gate.gameTimeMs >= M0_MOVE_TUTORIAL_AT_MS &&
  !gate.shownThisRun && !gate.popupOpen && !gate.menuOpen;

// ---------------------------------------------------------------------------
// 教習ビート(TUTORIAL_STAGE.md「M0 チュートリアル進行案」・社長裁定v0.25.2286〜2291)
//
// M0は**左が透明壁の一本道で戻れない**ので、「xを通過したら発火」で順序が保証できる。
// 判定をここに純関数として置き、`useGameLoop` には**呼ぶだけ**を残す
// (CLAUDE.md 実装精度の規律4「配線ロジックは純関数に切り出してテスト」)。
//
// 区域の並び(`AREA_THRESHOLDS`)に乗せてある:
//   0〜1500 = 軍備   … 射撃・近接(+クリティカル+フィニッシュ)・カウンター・成長
//   1500     = 研究入場 … 区域の説明
//   3000     = デンジャー入場 … ハンター出現(既存の凶悪ハンターと同じ境界)
// ---------------------------------------------------------------------------

export type M0Beat = 'shoot' | 'melee' | 'counter' | 'levelup' | 'area' | 'hunter' | 'ammo';

/** 教習1本あたりに倒させる数(社長指示v0.25.2300「3体ずつくらい」)。1体ずつ順番に出す。 */
export const M0_PRACTICE_COUNT = 3;

/** ビートの定義。順序=この配列の順(必ず前のビートから先に出る)。 */
export interface M0BeatDef {
  id: M0Beat;
  tutorial: TutorialId;
  /** このx以上で発火(px・出撃地点からの距離)。レベル条件のビートは undefined。 */
  atX?: number;
  /** このレベル以上で発火。位置ではなく成長で決まるビート用。 */
  atLevel?: number;
  /** 開幕の会話(グレッグ×2→ジュン×2)が流れ終わった直後に発火する。 */
  afterConvo?: boolean;
  /** 台本で出した敵を全部倒した直後に発火する(前のビートの終わり方が入口になる)。 */
  afterEnemyCleared?: boolean;
  /**
   * 近接の教習の**続きの説明**(TUTORIAL_STAGE.md「★M0 の全体構成」#3・社長確定2026-11-29)。
   * 近接・クリティカル・フィニッシュを**1体の相手で一続き**に教える。ビート自体は近接の説明で始まり、
   * 同じ相手を殴り続ける途中で、クリティカルの説明 → フィニッシュの説明を順に差し込む
   * (判定は純関数 `nextM0DrillPopup`)。ビートを分けないのは、分けると「敵が湧く前に次の説明待ち」になるため。
   */
  drillPopups?: { crit: TutorialId; finish: TutorialId };
  /**
   * 説明を**最初の松明が近づいた時**まで後回しにする(社長指示2026-11-29「松明のチュートリアル」)。
   * ビート(松明の配置・弾薬の解禁)は位置で始め、説明だけを `m0TorchNear` が成立した時に出す。
   */
  popupNearTorch?: boolean;
  /**
   * カウンター教習: **最初の1発だけ**、弾が届く直前に短いスローを入れる(社長確定2026-11-29 #4)。
   * 判定は `m0CounterSlowCue`、倍率の形は `m0CounterSlowScale`(入りも抜けも加減速=慣性MUST)。
   */
  counterSlow?: boolean;
  /**
   * 発火は位置で決めないが、**未発火の間はここより先へ進ませない**透明壁(`m0AdvanceLimit` だけが読む)。
   * 成長(レベル)のビート用: 上がらないまま区域へ進む道を無くす(社長確定2026-11-29 #5「台本で必ず1回上げる」)。
   * `gateX` と違い、ここまで歩いて来なくても条件を満たせば発火する(上がった瞬間に説明を出すため)。
   */
  wallX?: number;
  /** 条件に加えて「台本の敵が全部片付いている」ことも要る(戦闘の最中に説明を割り込ませない)。 */
  whenClear?: boolean;
  /**
   * 付随イベント: 敵を出す。**`count` 体を一気にではなく1体ずつ**出す(社長指示v0.25.2300
   * 「それぞれのチュートリアルで3体ずつくらい倒させて練習させてあげる。一気に出さずに順番に」)。
   * 倒すたびに次が出る。全部倒し切るまで次のビートへは進まない。
   */
  spawn?: {
    type: 'zombie' | 'skeleton' | 'plant'; dx: number; dy: number; count?: number;
    /** 近接何発で落ちる体力にするか(未指定=素の体力)。教習ごとに「何発目で何が起きるか」を作る。 */
    meleeHits?: number;
  };
  /**
   * クリティカル演習。true の間は**近接3発ごとに必ずクリティカル**が出る(store の `M0_FORCED_CRIT_AT_HIT`)。
   * 近接の教習の1体で「3発目にクリ → 崩れた所へフィニッシュ」を作るために使う。
   */
  critDrill?: boolean;
  /** ポップアップの前に流す掛け声(左上の通信)。**説明より先に、状況の理由を言う**。 */
  callouts?: readonly { speaker: string; text: string }[];
  /**
   * このビートで解禁する要素(社長指示v0.25.2293「解禁されるまで封印」)。
   * 'ammo' は**ランダムな弾薬ドロップの解禁**(社長指示v0.25.2319)。弾を拾う教習(id:'ammo')より前に
   * 偶然の拾得で弾が増えてしまうと、「弾が尽きたから近接に切り替える」という台本の筋が崩れるため。
   */
  unlock?: 'melee' | 'ammo';
  /**
   * このビートを行う場所(px)。ここに**歩いて到達するまで発火しない**うえ、
   * **未発火の間はここより先へ進めない**(透明壁)。社長指示v0.25.2297
   * 「一体倒した後、間髪入れずに次に行くのを一拍置きたい/その前までしか移動できないダンジョン」。
   * 条件(敵を倒した等)を満たしても、**次の場所まで歩く**という一拍が必ず挟まる。
   */
  gateX?: number;
  /**
   * 条件を満たしてから**この時間だけ待って**から出す(ms)。
   * 区域の銘打ち(`WallInscription`・約4秒)のような**先に見せたい演出**があるビート用。
   * 待たずにポップアップを出すと、ポップアップがゲームを止める一方で銘打ちは**実時間の
   * `setTimeout` で進む**ため、読んでいる間に演出が終わって消えてしまう(社長報告v0.25.2297
   * 「エリアタイトル表示が一瞬すぎて見えない」)。
   */
  delayMs?: number;
  /**
   * 前提ビート。これが出ていないと発火しない。
   * 「前のビートの終わり方が次の入口になる」台本(社長指示v0.25.2293)を成立させるための鍵で、
   * これが無いと **`afterEnemyCleared` は開幕(敵0体)で即成立して近接が射撃を追い越す**。
   * また、封印を解くビートより先に、それを使う教習が出るのも防ぐ。
   */
  requires?: M0Beat;
  /**
   * このxを越えたらもう出さない(見送る)。位置で決まらないビート(レベル等)が
   * **条件を満たさないまま後続を止め続ける**のを防ぐ番人。
   * 例: 敵を倒さずに走り抜けるとレベルが上がらない → `levelup` が永久に未発火になり、
   * これが後続を塞ぐと `area`/`hunter` が二度と出ない(=進行不能のチュートリアル)。
   */
  expireAfterX?: number;
}

// x位置は叩き台(TUTORIAL_STAGE.md)。区域境界(1500=研究 / 3000=デンジャー)だけは
// `AREA_THRESHOLDS` と一致していることに意味があるので勝手に動かさないこと。
//
// 関門(gateX)の間隔について(社長報告v0.25.2301「最初の移動チュートリアルの移動できる範囲が狭すぎる」):
// **最初の関門は「開幕の会話が流れ切るまで歩ける距離」**が要る。近すぎると、会話を聞いている途中で
// 壁に当たって足踏みすることになり、動ける箱が狭く感じる。→ 300→**800**(左端-100からの実移動900px)。
// 以降の関門は「少し歩いたら次」で足りる。2026-11-29 に近接/クリティカル/フィニッシュを1つの教習へ
// まとめた(社長確定 #3)ので、関門は 射撃800 / 近接1000 / カウンター1150 / 成長の壁1400 の4つ。
// **全て区域境界(1500)より手前**=区域の説明より先に戦闘教習と成長を終わらせる。
// ※戦闘中は壁が外れる(v0.25.2305)ので、間隔の狭さは可動域に影響しない。

/** 近接の教習の相手の体力=近接何発ぶんか。3発目のクリ(とその後の数発)では落ちず、崩れた所をフィニッシュで仕留める台本。 */
export const M0_MELEE_DRILL_HITS = 8;
/** クリティカルの説明を、クリが出てから何ms後に出すか(根拠は近接ビートの注記)。 */
export const M0_CRIT_POPUP_DELAY_MS = 700;

export const M0_BEATS: readonly M0BeatDef[] = [
  // 開幕の会話が終わった**直後**に、グレッグの号令で始める(社長台本v0.25.2293)。
  // 位置では出さない=会話→戦闘が途切れない。弾は「ちょうど倒せてちょうど切れる」量に台本側で詰める
  // (useGameLoop 側で設定)。味方も撃つがダメージは0=演出。
  {
    id: 'shoot', tutorial: 'm0-shoot', afterConvo: true, gateX: 800,
    spawn: { type: 'zombie', dx: 420, dy: 0 },
    callouts: [{ speaker: 'グレッグ', text: '変異体だ！構えろ！' }],
  },
  // **弾切れの状態から始まる**。前のビートの終わり方(弾がちょうど切れる)がそのまま入口になる。
  // ここで初めて近接を解禁する(それまでは振れない=社長指示v0.25.2293の封印)。
  // **1体を殴り続けて、近接 → クリティカル → フィニッシュを一続きに教える**(社長確定2026-11-29 #3)。
  //  - `critDrill` で近接3発目が必ずクリ(=崩れる)。
  //  - 体力は近接 `M0_MELEE_DRILL_HITS` 発ぶん=クリでは落ちない。崩れが解けても次のクリ(6発目)まで持つ。
  //  - 崩れた相手への近接は雑魚なら一撃で倒れる(フィニッシュ)。ここで初めて倒れる。
  // **クリの説明の待ち(M0_CRIT_POPUP_DELAY_MS=700)の根拠(上下から挟んである)**:
  //   下限=クリの演出(金色の数字・黄リング 260〜520ms)が出切ってから説明する
  //        (社長指摘v0.25.2307「クリティカル演出出る前にポップアップが出ちゃってる」)。
  //   上限=**次の近接が出せるのは820ms後**(`COUNTER_WINDOW 400` + `COUNTER_COOLDOWN 420`)。
  //        越えると崩した相手を倒してから説明することになり、順序が壊れる。
  {
    id: 'melee', tutorial: 'm0-melee', afterEnemyCleared: true, requires: 'shoot', gateX: 1000,
    spawn: { type: 'skeleton', dx: 150, dy: 0, count: 1, meleeHits: M0_MELEE_DRILL_HITS },
    critDrill: true,
    drillPopups: { crit: 'm0-crit', finish: 'm0-finish' },
    callouts: [
      { speaker: 'ジュン', text: '弾切れです！' },
      { speaker: 'グレッグ', text: 'お前しか近距離で戦えない！頼んだぞ！' },
    ],
    unlock: 'melee',
  },
  // **カウンター=飛んでくる弾を近接で弾き返す**技(反射弾は10倍)。社長指摘v0.25.2299
  // 「近接フィニッシュとカウンターがごっちゃ/カウンターの時は遠距離弾の敵が必要」。
  // 近接で殴りに行く相手だと**弾が飛んでこない**ので、相手は**遠距離から撃つ型(plant)**。
  // 最初の1発だけ、届く直前に短いスロー(社長確定2026-11-29 #4)。
  {
    id: 'counter', tutorial: 'm0-counter', gateX: 1150, afterEnemyCleared: true, requires: 'melee',
    spawn: { type: 'plant', dx: 300, dy: 0 }, counterSlow: true,
  },
  // 成長(社長確定2026-11-29 #5「分かりやすい3択」「台本で必ず1回上げる」)。
  // カウンターの練習が片付いたら、足りない分の結晶を台本が置く(`m0LevelUpGemValue`)=必ず Lv2 に届く。
  // 上がった瞬間(選択の画面が開く前)に説明を出す。上がるまでは成長の壁(1400)より先へ進めない。
  { id: 'levelup', tutorial: 'm0-levelup', atLevel: 2, requires: 'counter', wallX: 1400, whenClear: true },
  // 研究区域へ入った瞬間(社長指示v0.25.2288)。※踏破儀式は端末で初回1回きりなので**位置で判定する**。
  // 区域の説明。**演出(銘打ち)は説明を読んでから**出す(社長指示v0.25.2305)ので、ここでは待たない
  // (v0.25.2297 の delayMs=4200 は撤回。useGameLoop 側が銘打ちを預かって後で出し直す)。
  // requires: 戦闘中は壁が外れるため、練習の途中で先へ走って区域の説明だけ先に見てしまわないよう鎖でつなぐ。
  { id: 'area', tutorial: 'm0-area', atX: 1500, requires: 'levelup' },
  // デンジャー入場=ハンター出現(社長指示v0.25.2287)。湧かせるのは useGameLoop 側(専用の配置)。
  // グレッグの通信(社長確定2026-11-29 #7)。
  {
    id: 'hunter', tutorial: 'm0-hunter', atX: 3000, requires: 'area',
    callouts: [{ speaker: 'グレッグ', text: 'やばいのが来た！走りながら撃て！' }],
  },
  // 逃げ道に**松明を並べる**(社長指示2026-11-29: 弾薬を直に置くのをやめ、壊すと必ず弾薬とスクラップが落ちる松明にする)。
  // 説明(松明は壊せる・弾薬とスクラップが落ちる・スクラップは武器商人で物資と交換できる)は、最初の松明が近づいた時に出す。
  // ここで初めてランダムな弾薬ドロップが解禁される(社長指示v0.25.2319)。これより前は
  // 近接キル/銃キルの抽選ドロップもエアドロップも出さない=「弾が尽きる」台本を偶然が壊さない。
  { id: 'ammo', tutorial: 'm0-torch', atX: 3160, requires: 'hunter', unlock: 'ammo', popupNearTorch: true },
];

export interface M0BeatGate {
  playerX: number;
  playerLevel: number;
  popupOpen: boolean;
  menuOpen: boolean;
  /** 開幕の会話(グレッグ×2→ジュン×2)が流れ終わったか。 */
  convoDone: boolean;
  /** 台本で出した敵が1体でも生きているか(生きている間は次のビートへ進めない)。 */
  scriptedEnemyAlive: boolean;
  /**
   * 今の教習で**まだ出していない残り**の数。1体ずつ出すので、倒した直後は一瞬「敵0体」になる。
   * これを見ないと、その隙に次のビートが始まってしまう(=練習が1体で終わる)。
   */
  scriptedWaveRemaining: number;
  /** この出撃で既に出したビート。 */
  fired: ReadonlySet<M0Beat>;
}

/**
 * 今、プレイヤーが越えられない前線(px)。未発火ビートのうち**最初の関門**。
 * これが無いと、教習中の敵を置き去りにして先へ走れてしまう(台本が崩れる)。
 * 関門を持つ未発火ビートが無ければ null=制限なし。
 */
export const m0AdvanceLimit = (fired: ReadonlySet<M0Beat>, waveActive: boolean): number | null => {
  // **戦闘中は壁を外す**(社長指摘v0.25.2305「近接チュートリアル、移動可能距離が短すぎる」)。
  // 関門の役目は「戦う前に先へ行かせない」ことと「倒した直後に次を始めない一拍」であって、
  // **戦っている最中に狭い箱へ閉じ込めること**ではない。練習中は自由に動き回れた方がいい。
  // 先へ走られても、次のビートは `requires`(前のビートが済んでいること)で塞いであるので順序は壊れない。
  if (waveActive) return null;
  for (const beat of M0_BEATS) {
    if (fired.has(beat.id)) continue;
    if (beat.gateX !== undefined) return beat.gateX;
    if (beat.wallX !== undefined) return beat.wallX;
  }
  return null;
};

/**
 * 今出すべきビートを1つ返す(無ければ null)。
 * **未発火のうち定義順で最も早い、条件を満たしたもの**を返す。ポップアップは表示中に
 * `popupOpen` で塞がるので、仮に複数が同時に条件を満たしても**定義順に1つずつ**出る。
 * `expireAfterX` を越えた未発火ビートは見送る(後続を塞がない)。
 */
export const nextM0Beat = (gate: M0BeatGate): M0BeatDef | null => {
  if (gate.popupOpen || gate.menuOpen) return null; // 重ねない・裏で出さない
  for (const beat of M0_BEATS) {
    if (gate.fired.has(beat.id)) continue;
    if (beat.expireAfterX !== undefined && gate.playerX >= beat.expireAfterX) continue; // 見送り
    if (beat.requires !== undefined && !gate.fired.has(beat.requires)) continue;         // 前提待ち
    // 関門: そこまで歩いて来るまでは発火しない(=倒した直後に次が始まらない・一拍が入る)。
    if (beat.gateX !== undefined && gate.playerX < beat.gateX) return null;
    // 戦闘の最中には割り込ませない(片付くまで待つ。後続も追い越させない)。
    if (beat.whenClear && (gate.scriptedEnemyAlive || gate.scriptedWaveRemaining > 0)) return null;
    const byX = beat.atX !== undefined && gate.playerX >= beat.atX;
    const byLevel = beat.atLevel !== undefined && gate.playerLevel >= beat.atLevel;
    const byConvo = beat.afterConvo === true && gate.convoDone;
    // 「前の台本の敵を片付けたら次」。倒しきるまでは次の説明を被せない。
    // 「前の台本の敵を**全部**片付けたら次」。1体ずつ出す途中の空白では進めない。
    const byCleared = beat.afterEnemyCleared === true && !gate.scriptedEnemyAlive && gate.scriptedWaveRemaining <= 0;
    if (byX || byLevel || byConvo || byCleared) return beat;
  }
  return null;
};

// ---------------------------------------------------------------------------
// 近接の教習の続きの説明(クリティカル → フィニッシュ)。社長確定2026-11-29 #3。
// 1体の相手を殴り続ける途中で、①クリが出て演出が出切ったらクリの説明 ②相手が崩れて(気絶して)いる所で
// フィニッシュの説明、の順に出す。どちらも1回だけ。
// ---------------------------------------------------------------------------
export interface M0DrillPopupGate {
  /** 演習中に強制クリが出たゲーム時刻(ms)。まだなら null。 */
  critLandedAt: number | null;
  critShown: boolean;
  finishShown: boolean;
  /** 台本の相手が今崩れている(気絶中)か。 */
  targetStunned: boolean;
  popupOpen: boolean;
  nowMs: number;
}
export const nextM0DrillPopup = (g: M0DrillPopupGate): 'crit' | 'finish' | null => {
  if (g.popupOpen) return null;
  if (!g.critShown) {
    return g.critLandedAt !== null && g.nowMs >= g.critLandedAt + M0_CRIT_POPUP_DELAY_MS ? 'crit' : null;
  }
  // クリの説明を読み終えた後、相手がまだ崩れていればフィニッシュの説明。
  // 崩れが解けていたら、次のクリ(=次に崩れた時)まで待つ。
  if (!g.finishShown && g.targetStunned) return 'finish';
  return null;
};

// ---------------------------------------------------------------------------
// カウンター教習の初回スロー(社長確定2026-11-29 #4)。
// ---------------------------------------------------------------------------
/** 弾が届く何ms前にスローへ入るか(等速の弾速で数える)。弾き返しの受付に入る少し前。 */
export const M0_COUNTER_SLOW_LEAD_MS = 450;
/** スローの底の倍率(1=等速)。 */
export const M0_COUNTER_SLOW_SCALE = 0.2;
/** 入り(等速→底)・底の保持・抜け(底→等速)の長さ(実時間ms)。入りも抜けも加減速する(慣性MUST)。 */
export const M0_COUNTER_SLOW_IN_MS = 160;
export const M0_COUNTER_SLOW_HOLD_MS = 650;
export const M0_COUNTER_SLOW_OUT_MS = 420;
export const M0_COUNTER_SLOW_TOTAL_MS = M0_COUNTER_SLOW_IN_MS + M0_COUNTER_SLOW_HOLD_MS + M0_COUNTER_SLOW_OUT_MS;

export interface M0IncomingShot { x: number; y: number; dirX: number; dirY: number; speed: number }
/**
 * スローに入るべきか: プレイヤーへ向かってくる敵の弾のうち、等速で `M0_COUNTER_SLOW_LEAD_MS` 以内に届くものがあるか。
 * 「向かってくる」=弾の進む向きとプレイヤーへの向きが概ね揃っている(横をかすめて行く弾では入らない)。
 * speed は px/秒。
 */
export const m0CounterSlowCue = (shots: readonly M0IncomingShot[], px: number, py: number): boolean => {
  for (const s of shots) {
    const dx = px - s.x, dy = py - s.y;
    const dist = Math.hypot(dx, dy);
    const dl = Math.hypot(s.dirX, s.dirY);
    if (dist < 1 || dl < 1e-6 || s.speed <= 0) continue;
    const cos = (dx * s.dirX + dy * s.dirY) / (dist * dl);
    if (cos < 0.85) continue; // 向かってきていない
    if ((dist / s.speed) * 1000 <= M0_COUNTER_SLOW_LEAD_MS) return true;
  }
  return false;
};
/** スローの倍率の形(経過ms → 倍率)。入り=easeInOut で落ち、底を保持、抜け=easeInOut で戻る。範囲外は1。 */
export const m0CounterSlowScale = (elapsedMs: number): number => {
  if (elapsedMs < 0 || elapsedMs >= M0_COUNTER_SLOW_TOTAL_MS) return 1;
  const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
  const lo = M0_COUNTER_SLOW_SCALE;
  if (elapsedMs < M0_COUNTER_SLOW_IN_MS) return 1 - (1 - lo) * ease(elapsedMs / M0_COUNTER_SLOW_IN_MS);
  const t = elapsedMs - M0_COUNTER_SLOW_IN_MS;
  if (t < M0_COUNTER_SLOW_HOLD_MS) return lo;
  return lo + (1 - lo) * ease((t - M0_COUNTER_SLOW_HOLD_MS) / M0_COUNTER_SLOW_OUT_MS);
};

// ---------------------------------------------------------------------------
// 成長: 台本で必ず1回上げる(社長確定2026-11-29 #5)。
// ---------------------------------------------------------------------------
/**
 * カウンターの練習が片付いた時点で次のレベルに足りなければ、足りない分の結晶の値(拾う前の素の値)を返す。足りていれば 0。
 * 拾った時に掛かる倍率(M0 は経験値が減る)を `gainMult` で打ち消して渡す=拾えば必ず届く。
 */
export const m0LevelUpGemValue = (experience: number, toNext: number, gainMult: number): number => {
  const short = toNext - experience;
  if (short <= 0) return 0;
  return Math.ceil(short / Math.max(1e-6, gainMult)) + 1; // +1=丸めの取りこぼし防止
};
/** 結晶をプレイヤーの何px先に置くか(進む向きに置いて、歩けば拾える)。 */
export const M0_LEVELUP_GEM_AHEAD_PX = 110;

// ---------------------------------------------------------------------------
// 逃げ道の松明(社長指示2026-11-29「弾薬を直に置かず、壊すと弾薬とスクラップが必ず落ちる松明を逃げ道に並べる」)。
// ---------------------------------------------------------------------------
/** 何本並べるか / 最初の1本までの距離 / 間隔(px)。縦は可動域(±100)の内側で互い違い。 */
export const M0_TORCH_COUNT = 4;
export const M0_TORCH_FIRST_AHEAD_PX = 260;
export const M0_TORCH_SPACING_PX = 300;
export const M0_TORCH_Y_OFFSETS: readonly number[] = [-30, 40, -45, 25];
/** 松明の足元の並び。fromX=置いた瞬間のプレイヤーの中心x、baseY=プレイヤーの中心y。 */
export const m0TorchLayout = (fromX: number, baseY: number): { footX: number; footY: number }[] =>
  Array.from({ length: M0_TORCH_COUNT }, (_, i) => ({
    footX: fromX + M0_TORCH_FIRST_AHEAD_PX + i * M0_TORCH_SPACING_PX,
    footY: baseY + M0_TORCH_Y_OFFSETS[i % M0_TORCH_Y_OFFSETS.length],
  }));
/** 松明の説明を出す距離(px・プレイヤー中心から松明の足元まで)。画面の中ほどに入った頃。 */
export const M0_TORCH_TUTORIAL_NEAR_PX = 220;
/** 最初の松明が近づいたか(説明を出す合図)。 */
export const m0TorchNear = (px: number, py: number, torches: readonly { footX: number; footY: number }[]): boolean =>
  torches.some(t => Math.hypot(t.footX - px, t.footY - py) <= M0_TORCH_TUTORIAL_NEAR_PX);
