// ボスメーカー横展開・第1弾(BOSS_MAKER.md §6 フェーズ4): 賞金首4種の**可変チューニングテーブル**。
//
// 方針は idol と同じ「台本はコード / 数字はテーブル」(BOSS_MAKER.md §2-2):
//  - 状態機械(bountyTick.ts)のロジックは一切変えず、**数値の置き場所だけ**をここへ移す。
//  - 既存コードは使用時参照(tick中/描画中に読む)なので、テーブルのプロパティを読む形にすれば
//    挙動は1バイトも変わらない。**既定値は現行の実装値と完全一致**(=リファクタとして無変更)。
//  - 判定(bountyTick/levelUpGate)と描画(pixiScene)は**このテーブルの同じ場所を読む**。
//    どちらか一方が古い定数を読むと「赤いのに当たらない」になるので、寸法は必ずここに1つだけ置く。
//
// ★このファイルは**依存の軽い葉**でなければならない(import は deepClone / bountyDims /
//   bossTelegraph の3つ=いずれも store を触らない層だけ)。理由は bountyDims.ts 冒頭の
//   「gameStore → levelUpGate → bountyTick → gameStore の循環importで本番バンドルがTDZ=起動直後
//   真っ暗」(v0.25.3390)。levelUpGate.ts が寸法をここから読むので、**gameStore を import しないこと**。
//   その代わり、gameStore にある輸入技の値(werewolf/pumpkin)は**値を複製し、一致は
//   bountyScript.test.ts が実体を import して機械検査する**(bossTelegraph.ts / bountyTriple.ts と
//   同じ確立済みの作法)。
//
// 未対応(★次バッチ): 三段突き(bountyTriple.ts)・射撃サイクル(bountyShots.ts)・レーザー(輸入=
//   mimirLaserTrack.ts の寸法をそのまま使う技)・HP基準値(BOUNTY_BASE_HP=4体共通)・中立時間
//   (BOUNTY_NEUTRAL_MS=4体+共通経路で共有)。いずれも「共有されている/別の葉が正」なので、
//   テーブル化には持ち主側の分解が要る。
import { deepCloneTuning } from './deepClone';
import { withRecoverFloor } from './bossTelegraph';

/** 技ごとのノックバック(距離と時間。速度はknockbackSpeedForが逆算する)。 */
export interface BountyKnockback { distPx: number; ms: number }

// ================================================================================================
// バス停(bounty-ranged)
// ================================================================================================
export interface BountyRangedTuning {
  /** 引き撃ちの帯(これより近いと後退・遠いと詰める)。 */
  kite: { min: number; max: number };
  /** 押しのけ(小KB・カウンター可・分類1=判定に揃える。得物=標識の薙ぎ)。 */
  push: {
    /** 発動距離(§4「近接されたら押しのけ」)。 */
    pickRange: number;
    windup: number;
    /** 帯(カプセル)の長さ。 */
    reach: number;
    halfWidth: number;
    damage: number;
    recover: number;
    kb: BountyKnockback;
  };
  /** 通常のポツポツ撃ちの弾(共通弾・型3種のサイクルは bountyShots.ts が持つ)。 */
  shot: { speed: number; damage: number; size: number };
  /** 輸入=ミーミル型レーザー。**寸法/溜め/発射時間は本物(mimirLaserTrack.ts)のまま**=ここには無い。 */
  laser: { damage: number; recover: number; cdMs: number };
  /** 取り巻き召喚(交戦開始1回だけ)。 */
  escort: { count: number };
  /** 三段突き。**寸法/溜め/段のタイミングは bountyTriple.ts が正**=ここには硬直だけ。 */
  triple: { recover: number };
  /** 標識の先端(構えの中心=手元から先端まで)。発射起点(判定)と構えの絵(描画)が同じ値を読む。 */
  signTipPx: number;
}

export const BOUNTY_RANGED_TUNING: BountyRangedTuning = {
  kite: { min: 340, max: 560 },
  push: {
    pickRange: 110,
    windup: 500,
    reach: 82,
    halfWidth: 34,
    damage: 8,
    recover: withRecoverFloor(700),
    kb: { distPx: 100, ms: 240 },
  },
  shot: { speed: 260, damage: 10, size: 10 },
  laser: { damage: 24, recover: withRecoverFloor(900), cdMs: 9000 },
  escort: { count: 2 },
  triple: { recover: withRecoverFloor(900) },
  signTipPx: 120,
};

// ================================================================================================
// 馬乗り(bounty-melee)
// ================================================================================================
export interface BountyMeleeTuning {
  /** 密着=コンボ帯。 */
  meleeMax: number;
  /** 遠距離にこれだけ居ると懲罰狙撃(§4③「近寄らざるを得ない」)。 */
  farMs: number;
  /** 突進(輸入=werewolf の windup→charge)。 */
  /**
   * 突進(輸入=werewolf の windup→charge)。reach=走る距離(狙いの点までの長さ)・pickReach=突進を選ぶ間合い
   * (2026-12-03 に分けた。reach を1.5倍にしても、突進を選ぶ間合い=懲罰狙撃との棲み分けは変えないため)。
   */
  charge: { windup: number; maxMs: number; speedMult: number; reach: number; pickReach: number; recover: number };
  /** ダッシュ後の360度ムチ振り。判定=自分中心の円(鞭の長さ)。 */
  whip360: { windup: number; active: number; radius: number; damage: number };
  /** 3段コンボ(速→速→遅・終端パニッシュ窓)。 */
  combo: {
    range: number;
    halfWidth: number;
    /** 各段の予告(3段ぶん)。 */
    windup: [number, number, number];
    damage: [number, number, number];
    /** 1・2段目の間だけの短い硬直(カウンター可)。 */
    stepRecover: number;
    /** 終端=確定パニッシュ窓。 */
    finishRecover: number;
    /** 終段だけ小さく押し出す。 */
    kb: BountyKnockback;
  };
  /** 輸入=懲罰狙撃(idol snipe の値の複製。ダメージのみ弱体化)。 */
  snipe: { windup: number; active: number; range: number; halfWidth: number; damage: number; recover: number };
}

export const BOUNTY_MELEE_TUNING: BountyMeleeTuning = {
  meleeMax: 130,
  farMs: 2000,
  charge: {
    // ★gameStore の WEREWOLF_* の複製(このファイルは store を import しない葉)。
    // 一致は bountyScript.test.ts が実体を import して機械検査する。
    windup: 600,      // = WEREWOLF_WINDUP_MS
    maxMs: 4200,      // = WEREWOLF_CHARGE_MAX_MS(2800)× 1.5(2026-12-03・走る距離1.5倍に合わせて打ち切りも1.5倍=減速中でも旧と同じ割合で届く)
    speedMult: 9,     // = WEREWOLF_CHARGE_SPEED_MULT(3) × 3(社長指示v0.25.3473)
    // 走る距離 420→630(社長指示2026-12-03「ボス系の突進もっと距離ほしい」= 1.5倍・速さはそのまま)。
    // 走る速さ=歩行(50×2/3)×9×ゲームスピード1.2 ≒ 360px/s → 630px は約1.75秒。移動半減(クリ/重力/氷)の間は約3.5秒かかり
    // 旧打ち切り2800では届かなくなるので、maxMs も × 1.5(4200)にした(旧420が半減で届いていた条件では今も届く)。
    reach: 630,
    // 突進を選ぶ間合いは旧 reach の 420 のまま(これを630へ広げると遠距離の長居=懲罰狙撃の窓を突進が先取りしてしまう)。
    pickReach: 420,
    recover: withRecoverFloor(700),
  },
  // 社長指示v0.25.3473「ダッシュ後に360度、ムチ振り攻撃。(慣性入れてね)」。判定=自分中心の円(鞭の長さ)。
  // 公平の物差し: 起点=近接がギリギリ届く位置(賞金首44x44の縦横平均22+74=96)→ 必要
  // (170-96)/104.4*1000 ≒ 709ms … 予告750msで合格(見てから離れられる)。半径を触ったらここも見直す。
  whip360: { windup: 750, active: 420, radius: 170, damage: 12 },
  combo: {
    range: 130,
    halfWidth: 28,
    windup: [900, 500, 900], // 社長指示2026-08-26「3連コンボ、900、500、900で」(旧: 480/480/900)
    damage: [14, 14, 20],
    stepRecover: 220,
    finishRecover: withRecoverFloor(1400),
    kb: { distPx: 70, ms: 220 },
  },
  // 輸入=懲罰狙撃(§4③・idolScript snipe の値の複製=完全同一。ダメージのみ弱体化)。
  snipe: { windup: 1100, active: 200, range: 900, halfWidth: 40, damage: 22, recover: withRecoverFloor(900) },
};

// ================================================================================================
// 鋏(bounty-balance)
// ================================================================================================
export interface BountyBalanceTuning {
  /** 近=薙ぎ払い / 遠=跳びかかり の境目。 */
  nearMax: number;
  sweep: { range: number; halfWidth: number; windup: number; damage: number; recover: number };
  /** ★v0.25.3580(社長指示「取り掛かりを、今の単発と、3連発で分ける」): 薙ぎの3連発版。
   *  帯は単発より少し狭く、その代わり2-3発目の予告が早い。長さ(range)と締めの硬直は単発と共有。 */
  sweepTriple: {
    /** 取り掛かり(近距離の薙ぎ開始)で3連発を引く確率。残りは単発。 */
    chance: number;
    halfWidth: number;
    /** ★v0.25.3582(社長指示・貼り戻しに手書き追記「帯の長さ=200px」): 3連発専用の帯の長さ。
     *  単発(sweep.range)より短い=単発と共有をやめて分離した。 */
    range: number;
    /** 発ごとの予告ms。1発目=単発と同じタメ、2-3発目は早い(社長指示)。 */
    windup: [number, number, number];
    /** 発間の切り返しms(この間に向きを取り直す)。 */
    stepRecover: number;
    /** 1発あたりのダメージ。 */
    damage: number;
  };
  /** ★v0.25.3581(社長指示): 近距離台本「バックロール→高速弾→飛びかかり」。
   *  ロールで距離を空け、速い弾を1発差し込み、そのまま跳びかかり(leap)へ繋ぐ。 */
  rollCombo: {
    /** 近距離取り掛かりでこの台本を引く確率(先に判定。残りを単発/3連発で分ける)。 */
    chance: number;
    /** バックロールの所要ms・下がる距離px(バス停のロールと同じ smoothstep 移動)。 */
    rollMs: number;
    rollDist: number;
    /** 高速弾の予告ms(この頭で狙いを固定=追尾しない)と発射後の間ms。 */
    shotWindup: number;
    shotRecover: number;
    /** 高速弾(弾の見た目は全ボス共通=赤い二重丸。速度だけ速い)。 */
    shot: { speed: number; damage: number; size: number };
  };
  /** 跳びかかり(輸入=pumpkin)。 */
  leap: { radius: number; windup: number; airMs: number; recover: number; damage: number };
}

export const BOUNTY_BALANCE_TUNING: BountyBalanceTuning = {
  nearMax: 170,
  // sweep.range 150→300(v0.25.3576貼り戻し)→250(社長指示v0.25.3579「薙払いの長さを250に短縮」)。
  // sweep.damage 18→25 = v0.25.3582 貼り戻し(社長確定)。
  sweep: { range: 250, halfWidth: 40, windup: 750, damage: 25, recover: withRecoverFloor(900) },
  // ★v0.25.3580導入→v0.25.3582貼り戻し: windup [750,350,350]→[1000,350,500](1発目のタメ深く・
  // 3発目やや遅らせて読ませる)+帯の長さ200(手書き追記=単発250から分離)。chance/幅/切り返しは叩き台のまま。
  sweepTriple: { chance: 0.5, halfWidth: 30, range: 200, windup: [1000, 350, 500], stepRecover: 150, damage: 18 },
  // ★v0.25.3581: 数値は全部叩き台。ロールはバス停(140px/180ms)より大きめに引いて弾の間合いを作る。
  // 弾速520=バス停の通常弾260の2倍(「高速弾」)。
  rollCombo: {
    chance: 0.34, rollMs: 300, rollDist: 190,
    shotWindup: 250, shotRecover: 150,
    shot: { speed: 520, damage: 10, size: 10 },
  },
  // ★v0.25.3576: 跳びかかりは元pumpkin輸入(複製)だったが、ボスメーカーの実機チューニングで
  // **鋏専用の値に確定**した(貼り戻し)。以後pumpkinとは独立(bountyScript.test.tsも裁定値の固定へ変更)。
  leap: {
    radius: 110,   // 旧: PUMPKIN_EXPLOSION_RADIUS(=54)
    windup: 1000,  // 旧: 3000 = PUMPKIN_CROUCH_MS
    airMs: 300,    // 旧: 1000 = PUMPKIN_JUMP_MS
    recover: 500,  // 旧: 1000。※硬直フロア(BOSS_RECOVER_FLOOR_MS=900)の外で確定(leapは元から未適用)
    damage: 22,
  },
};

// ================================================================================================
// 舞妓(bounty-maiko)
// ================================================================================================
export interface BountyMaikoTuning {
  nearMax: number;
  /** 手毬打ちの間合い。 */
  farMin: number;
  /** 型A→型Bへ1回だけ切り替わるHP割合。 */
  phaseHpFrac: number;
  /** 型切替時の舞い直し(短硬直・無敵なし)。 */
  reposeMs: number;
  /** 毬の薙ぎ(型A単発 / 型B2連。windupは2択ランダム=変則ディレイ)。 */
  naginata: {
    range: number;
    halfWidth: number;
    /** 型A単発の予告(2択)。 */
    windup: [number, number];
    /** 型B・1段目=速。 */
    windup1: [number, number];
    /** 型B・2段目=遅。 */
    windup2: [number, number];
    damage: number;
    recover: number;
    /** 2連の1段目→2段目の間の短い硬直。 */
    stepRecover: number;
  };
  /** 毬回し(自分中心円・回したまま踏み込む)。 */
  spin: { radius: number; windup: [number, number]; active: number; lungePx: number; damage: number; recover: number };
  /** 水鳥乱舞(型B専用大技・毬3連バウンド。着地円のみ判定)。 */
  suiu: {
    radius: number;
    /** 最終段だけ大円。 */
    finalRadiusMult: number;
    /** ホップ間隔=各ホップの予告時間そのもの(2択)。 */
    hopInterval: [number, number];
    /** 着地直前の移動(予告は継続表示)。 */
    travelMs: number;
    damage: number;
    /** 着地点のばらつき(プレイヤー位置＋この範囲)。 */
    offsetRange: number;
    recover: number;
  };
  /** 手毬打ち(遠距離・打ち出し→戻るブーメラン軌道)。 */
  boom: {
    range: number;
    hitRadius: number;
    windup: number;
    outMs: number;
    backMs: number;
    damage: number;
    recover: number;
  };
  /** ★v0.25.3584(社長指示「舞妓にもバックロール追加」): 近距離でロールして距離を空け、
   *  明けたら手毬打ち(boom)へ直結する台本(バス停・鋏のロールと同じ「移動→技」型)。 */
  backRoll: { chance: number; rollMs: number; rollDist: number };
}

export const BOUNTY_MAIKO_TUNING: BountyMaikoTuning = {
  nearMax: 150,
  farMin: 380,
  phaseHpFrac: 0.5,
  reposeMs: 500,
  // 毬の薙ぎ。型A=単発(windup=2択ランダム=変則ディレイ)/型B=2連(速→遅の順固定=レラーナ経験則。
  // 各段が独立して2択から抽選=個別予告)。
  naginata: {
    range: 140,
    halfWidth: 30,
    windup: [700, 1150],
    windup1: [550, 750],
    windup2: [900, 1300],
    damage: 16,
    recover: withRecoverFloor(900),
    stepRecover: 220,
  },
  // 毬回し(自分中心円・windup=2択ランダム)。★AOE_TELEGRAPH_AUDIT登録対象(escapeMs=短い方=800)。
  // §6.38 v11(社長裁定2026-08-15「毱回しは案Aで」): 中距離でしか選ばれないのに判定が自分中心の円で、
  // 実行中もボスが動かず**構造的に当たらない技**だった(社長指摘「毱回しは絶対当たらない」)。
  // 直し方=**回したままプレイヤー方向へ踏み込む**(lungePx)。判定円ごと前進するので中距離でも届く。
  spin: {
    radius: 180,
    windup: [800, 1300],
    active: 500,
    lungePx: 220,
    damage: 14,
    recover: withRecoverFloor(900),
  },
  // 水鳥乱舞(型B専用大技・毬3連バウンド・マレニア§2-4)。着地点=プレイヤー現在位置+抽選オフセット
  // (clampRectToPlayableArea適用)。ホップ間隔=2択ランダム(=各ホップの予告時間そのもの)。最終段のみ大円。
  // ホップ中の毬に接触判定なし=着地円のみ(v5承認)。乱舞後は長め硬直(パニッシュ窓)。
  // ★半径と予告は連動する: 社長指示v0.25.3460で着地円を50→100pxにした際、円から歩いて出るのに要る時間
  // (=(半径+自機14)/104.4*1000 = 613→1092ms)に合わせてホップ間隔を[400,600]→[850,1050]へ伸ばし、
  // 「見てから歩いて避けられる」公平の掟(bossTelegraph.minWindupMs・bountyTick.testで機械化)を保った。
  // **radius を触る時は hopInterval も一緒に見る**(テストが落ちて教えてくれる)。
  suiu: {
    radius: 100,
    finalRadiusMult: 1.8,
    hopInterval: [850, 1050],
    travelMs: 260,
    damage: 16,
    offsetRange: 90,
    recover: withRecoverFloor(1500),
  },
  // 手毬打ち(遠距離・打ち出し→戻るブーメラン軌道。判定=毬の絵に揃える=共通弾ではない)。
  // 社長指示v0.25.3460「手毬うちは遅すぎる、短すぎる。両方二倍にして」: 飛ぶ距離を2倍(500→1000)。
  // **往路/復路の時間(outMs/backMs)は据え置き**=同じ時間で倍の距離=速さも2倍(時間を縮めると
  // 往復が一瞬になり毬が読めなくなるため、時間ではなく距離で出す)。
  boom: {
    range: 1000,
    hitRadius: 30,
    windup: 750,
    outMs: 420,
    backMs: 420,
    damage: 14,
    recover: withRecoverFloor(900),
  },
  // ★v0.25.3584: 数値は叩き台(鋏のロール台本と同じ距離/時間・確率30%)。
  backRoll: { chance: 0.3, rollMs: 300, rollDist: 190 },
};

// ---- 既定値(リセット/差分表示用・BOSS_MAKER.md §2-2) --------------------------------------------
// テーブルとは**別のオブジェクト**として焼く(参照を共有すると「リセット」で戻せなくなる)。
export const BOUNTY_RANGED_TUNING_DEFAULTS: BountyRangedTuning = deepCloneTuning(BOUNTY_RANGED_TUNING);
export const BOUNTY_MELEE_TUNING_DEFAULTS: BountyMeleeTuning = deepCloneTuning(BOUNTY_MELEE_TUNING);
export const BOUNTY_BALANCE_TUNING_DEFAULTS: BountyBalanceTuning = deepCloneTuning(BOUNTY_BALANCE_TUNING);
export const BOUNTY_MAIKO_TUNING_DEFAULTS: BountyMaikoTuning = deepCloneTuning(BOUNTY_MAIKO_TUNING);
