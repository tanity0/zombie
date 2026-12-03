// ボスメーカー横展開・第4弾(BOSS_MAKER.md §6 フェーズ4): 裏ボス4体(ミーミル/ヨルムンガルド/
// スカジ/トール)の**可変チューニングテーブル**。
//
// 方針は idol / 賞金首 / 天使と同じ「台本はコード / 数字はテーブル」(BOSS_MAKER.md §2-2):
//  - 状態機械(useGameLoop.ts の裏ボスコントローラ)のロジックは一切変えず、**数値の置き場所だけ**
//    をここへ移す。既存コードは使用時参照(tick中/描画中に読む)なので、テーブルのプロパティを読む
//    形にすれば挙動は1バイトも変わらない。**既定値は現行の実装値と完全一致**(=リファクタとして無変更)。
//  - 判定(useGameLoop)と描画(pixiScene)は**このテーブルの同じ場所を読む**。どちらか一方が古い定数を
//    読むと「赤いのに当たらない」になるので、寸法は必ずここに1つだけ置く
//    (第1弾で確立: スカラーの再exportは数値のコピー=画面で動かしても古い値のまま。
//     **入れ子オブジェクトだけが live**)。
//
// ★このファイルは**依存の軽い葉**でなければならない(import は deepClone / bossTelegraph の2つ=
//   いずれも store を触らない層だけ)。理由は bountyDims.ts 冒頭の「gameStore → levelUpGate →
//   bountyTick → gameStore の循環importで本番バンドルがTDZ=起動直後真っ暗」(v0.25.3390)。
//   **gameStore を import しないこと。** よって `PLAYER_BASE_SPEED`(gameStore)や
//   `RANGE_BY_CATEGORY`(weaponUtils)から導かれていた値は**数値を複製し、実体との一致を
//   `hiddenBossTuning.test.ts` が機械検査する**(bossTelegraph.ts / bountyDims.ts と同じ作法)。
//
// ここに**無い**もの(=まだ画面から触れない・意図的):
//  - 技の**抽選**(距離帯・重み・フェーズ別の出し分け・連携の台本): mimirScript / jormungandScript /
//    skadiScript / thorScript / bossChoreography が正本(いずれも store 非依存の別の葉)。
//    天使・賞金首と同じ扱いで、テーブル化には持ち主側の分解が要る。
//  - **レーザーの寸法/溜め/中断窓**(MIMIR_LASER_RANGE / HALF_WIDTH / FIRE_MS / WINDUP_MS 等):
//    正本は `mimirLaserTrack.ts` で、**バス停(bounty-ranged)が同じ実体を輸入している**
//    (賞金首パネルも「寸法と溜めは本家と同じ=触れるのは威力・硬直・頻度だけ」で揃えてある)。
//    ここへ複製すると二重定義になるので置かない。ミーミル側で触れるのも威力・硬直・揺れだけ。
//  - **氷塊/氷刃の飛翔体そのもの**(SKADI_ICE_RADIUS / SKADI_BLADE_SPEED / SKADI_BLADE_HIT /
//    SKADI_BLADE_LIFE_MS): gameStore が持つ「置かれた物」側の値=store 非依存の葉には置けない。
//  - **場と交戦の値**(出現深度・帰巣の猶予/回復・召喚ヘイト距離・ワープフェード): 技の数字ではなく
//    「深層域という場」の寸法。触ると戦闘域そのものが食い違う(天使のアリーナ半径と同じ扱い)。
//  - **旧実装(`?<boss>script=0`)専用の抽選確率**(BOSS_DASH_CHANCE / MIMIR_LASER_CHANCE /
//    SKADI_ATTACK_CHANCE / MIMIR_LASER_AIM_TRACK): フォールバックは変更前の姿を保つのが役目なので
//    可変化しない(天使 §6 と同じ)。
import { deepCloneTuning } from './deepClone';
import { withRecoverFloor } from './bossTelegraph';

// =================================================================================================
// 4体共通(★複製して分岐を作らない=共有のまま1箇所に置く)
// =================================================================================================
/**
 * 裏ボス4体で**実際に共有されている**値(旧 `BOSS_*` 定数)。スキーマ側では「関係するボスのパネル」に
 * 同じパスで載せるが、ヘルプに「4体共通」と明記する(1つ動かすと全員が動く)。
 * ボスごとに複製すると挙動の構造が変わる=仕様変更なので、共有のままにしてある。
 *
 * ※トールは弾もダッシュも使わないので、共通のうち `actionMinMs` / `turnResponse` だけを読む
 *   (だからトールのパネルにはその2つしか出さない)。
 */
export interface HiddenCommonTuning {
  /** 次の特殊行動までの最短/最長(台帳 bossNeutralDelayMs が無い時のフォールバック+復帰時の間)。 */
  actionMinMs: number;
  actionMaxMs: number;
  /** 弾3連(立ち止まり→3発)。 */
  aimBurstMs: number;
  burstShots: number;
  burstGapMs: number;
  /** 全方位(立ち止まり→16発)。 */
  aimRadialMs: number;
  radialCount: number;
  /** 突進(3体共通・§6.28-5/7/9で同値)。 */
  dash: {
    windup: number; ms: number; speedMult: number;
    homing: number; backstepMult: number; recover: number;
  };
  /** 移動の慣性。目標速度へ寄せる係数(小さいほど慣性大=ぬるっと曲がる)。 */
  turnResponse: number;
}

/**
 * ★裏ボスの突進の強化(社長指示2026-11-30「裏ボス全体的に、突進の射程を伸ばしつつ、速度を上げて」)。
 * 3体共通の突進(ミーミル/ヨルムンガルド/スカジ): 全速の時間(dash.ms)はそのまま・速さ倍率×1.3 = 走る距離(射程)×1.3・速さ×1.3。
 *   赤い線の終点は beginHiddenDash が hiddenDashTravelPx(=速さ×倍率×ゲームスピード MOVE_SPEED_MULT×dash.ms)から作る。
 *   判定の1フレームの進み(hiddenDashRunStep)も同じ式(bossMoveDt=deltaTime×MOVE_SPEED_MULT)なので、
 *   「溜めの線の終点 = 走り出しの線の終点 = 止まる点」になる(hiddenDashStop.test.ts が 60fps / 30fps で固定)。
 * トールの突進: 終点=溜めの頭の相手の位置(固定の射程を持たない)ので、走る時間を ÷1.3 = 速さ×1.3。
 */
export const HIDDEN_DASH_BOOST = 1.3;

/**
 * ★ボス系の突進の距離を1.5倍(社長指示2026-12-03「ボス系の突進もっと距離ほしい」)。速さは据え置き=走る時間も1.5倍。
 *  - 裏ボス3体の突進: dash.ms(全速の時間)× これ → 射程(hiddenDashTravelPx・赤い線の終点)も自動で × これ。
 *  - トールの突進: 終点=起点 + (溜めの頭の狙い − 起点)× これ(狙いの先へ駆け抜ける)・moveMs × これ。
 *  - トールの一閃: issen.range × これ・issen.dashMs × これ。
 */
export const BOSS_CHARGE_REACH_MULT = 1.5;

/**
 * ★突進の止まり際(クリエイティブ監査2026-11-30): 最後の HIDDEN_DASH_STOP_MS だけ速さを 1.0→0.25 へ ease-out で落とす。
 * 落とした分の距離(= 150ms × 平均0.5 → 75ms ぶん)は走る時間を HIDDEN_DASH_STOP_EXTRA_MS 足して取り戻す
 * =射程(赤い線の終点=速さ×倍率×dash.ms)は変わらない。`dash.ms` は「全速で走った時の時間」のまま読む。
 */
export const HIDDEN_DASH_STOP_MS = 150;
export const HIDDEN_DASH_STOP_END_FACTOR = 0.25;
export const HIDDEN_DASH_STOP_EXTRA_MS = 75;
/** 残り時間 → 速さの倍率(残りが HIDDEN_DASH_STOP_MS より多い間は1)。 */
export const hiddenDashSpeedFactor = (remainMs: number): number => {
  if (remainMs >= HIDDEN_DASH_STOP_MS) return 1;
  const u = Math.max(0, Math.min(1, 1 - remainMs / HIDDEN_DASH_STOP_MS));
  return 1 - (1 - HIDDEN_DASH_STOP_END_FACTOR) * (1 - (1 - u) * (1 - u));
};
/**
 * 残り時間 remainMs のうちに、全速の何ms ぶん進むか(描画の「走る道の線」の終点=今の中心+全速度×これ)。
 * 閉じた式: 減速区間の倍率 f(u)=1−0.75·(1−(1−u)²)=0.25+0.75(1−u)² の積分。
 */
export const hiddenDashRemainFullSpeedMs = (remainMs: number): number => {
  const r = Math.max(0, remainMs);
  const T = HIDDEN_DASH_STOP_MS, k = 1 - HIDDEN_DASH_STOP_END_FACTOR;
  // 減速区間 [0,T] の中で、残り r' = min(r,T) を u=1−r'/T..1 で積分: ∫ f du × T
  const rIn = Math.min(r, T);
  const u0 = 1 - rIn / T;
  // ∫_{u0}^{1} (0.25 + 0.75(1−u)²) du = 0.25(1−u0) + 0.75·(1−u0)³/3
  const w = 1 - u0;
  const inStop = T * (HIDDEN_DASH_STOP_END_FACTOR * w + k * w * w * w / 3);
  return Math.max(0, r - T) + inStop;
};

/** 赤い線の長さ(=止まる点までの距離)。speed=歩行の速さ(px/s)・moveSpeedMult=ゲームスピード(useGameLoop の MOVE_SPEED_MULT)。 */
export const hiddenDashTravelPx = (speed: number, moveSpeedMult: number, speedMult: number = HIDDEN_COMMON_TUNING.dash.speedMult, fullMs: number = HIDDEN_COMMON_TUNING.dash.ms): number =>
  speed * speedMult * moveSpeedMult * (fullMs / 1000);
/** 描画へ渡す全速の速度(px/ゲーム秒)。走っている間の線の終点=中心+これ×hiddenDashRemainFullSpeedMs(残り)/1000。 */
export const hiddenDashFullSpeed = (speed: number, moveSpeedMult: number, speedMult: number = HIDDEN_COMMON_TUNING.dash.speedMult): number =>
  speed * speedMult * moveSpeedMult;
/**
 * 走りの1フレーム(判定)。nowMs=このフレームの**終わり**の時刻(useGameLoop の newGameTime)・dtMs=フレームの長さ(deltaTime×1000)。
 * フレームのうち走りの期限(untilMs)を越えた分は進まない(30fps でも止まる点が揃う)。速さの倍率はフレームの中点の残り時間で引く。
 */
export const hiddenDashRunStep = (
  x: number, y: number, dirX: number, dirY: number,
  speed: number, moveSpeedMult: number, untilMs: number, nowMs: number, dtMs: number,
  speedMult: number = HIDDEN_COMMON_TUNING.dash.speedMult,
): { x: number; y: number; factor: number } => {
  const frameStart = nowMs - dtMs;
  const effMs = Math.max(0, Math.min(nowMs, untilMs) - frameStart);
  const factor = hiddenDashSpeedFactor(untilMs - (frameStart + effMs / 2));
  const mv = speed * speedMult * moveSpeedMult * factor * (effMs / 1000);
  return { x: x + dirX * mv, y: y + dirY * mv, factor };
};
/** 溜めの後ずさりの1フレーム(px)。away=相手から離れる単位ベクトル。線(aiFrom/aiTarget)も同じだけ平行移動する。 */
export const hiddenDashBackstep = (
  speed: number, moveSpeedMult: number, dtMs: number, awayX: number, awayY: number,
  backstepMult: number = HIDDEN_COMMON_TUNING.dash.backstepMult,
): { dx: number; dy: number } => {
  const back = speed * backstepMult * moveSpeedMult * (dtMs / 1000);
  return { dx: awayX * back, dy: awayY * back };
};

export const HIDDEN_COMMON_TUNING: HiddenCommonTuning = {
  actionMinMs: 2600,   // = 旧 BOSS_ACTION_MIN_MS
  actionMaxMs: 4600,   // = 旧 BOSS_ACTION_MAX_MS
  aimBurstMs: 1000,    // = 旧 BOSS_AIM_BURST_MS(立ち止まり1秒後に3連発)
  burstShots: 3,       // = 旧 BOSS_BURST_SHOTS
  burstGapMs: 500,     // = 旧 BOSS_BURST_GAP_MS
  aimRadialMs: 2000,   // = 旧 BOSS_AIM_RADIAL_MS(立ち止まり2秒後に全方位)
  radialCount: 16,     // = 旧 BOSS_RADIAL_COUNT
  dash: {
    windup: 1000,      // = 旧 BOSS_DASH_WINDUP_MS(読める溜めは残すが待たせ過ぎない)
    ms: Math.round(700 * BOSS_CHARGE_REACH_MULT), // 旧 BOSS_DASH_MS 700 × 1.5 = 1050(2026-12-03・速さはそのまま距離1.5倍)
    speedMult: 4.4 * HIDDEN_DASH_BOOST, // 旧 BOSS_DASH_SPEED_MULT 4.4 × 1.3(2026-11-30・射程と速さを1.3倍)。実際の速さ=歩行×これ×MOVE_SPEED_MULT
    homing: 0.05,      // = 旧 BOSS_DASH_HOMING(基本は直進・少しだけ寄せる)
    backstepMult: 0.6, // 旧 BOSS_DASH_BACKSTEP_MULT 0.4 → 0.6(2026-11-30・溜めの後ずさりを大きく・クリエイティブ監査)
    recover: withRecoverFloor(800), // = 旧 BOSS_DASH_RECOVER_MS
  },
  turnResponse: 3.2,   // = 旧 BOSS_TURN_RESPONSE
};

/**
 * 各ボスのテーブルは**同じ共通オブジェクトを参照で持つ**(`common:` の中身は4体で1個)。
 * こうしてあるのは、ボスメーカーの欄が「ボスのテーブルからのパス」でしか値を指せないため
 * ——複製して各ボスに配ると「画面で動かしたのに片方だけ変わる」= 挙動の構造が変わる(仕様変更)。
 */
interface HiddenSharedHolder { common: HiddenCommonTuning }

// =================================================================================================
// ミーミル(mimir・§6.28-5)
// =================================================================================================
export interface HiddenMimirTuning extends HiddenSharedHolder {
  /**
   * レーザー。**寸法と溜めはここに無い**(mimirLaserTrack.ts が正本=バス停と共有)。
   * ここで触れるのは威力・硬直・発射中の揺れだけ(賞金首パネルのレーザー節と同じ切り分け)。
   */
  laser: { damage: number; shakeMag: number; recover: number };
  /** 群体の噛みつき(本体直下の円AoE)。半径は bodyCenteredAoe.ts が正本(不変条件テスト付き)。 */
  bite: { windup: number; recover: number; cdMs: number };
  /** 弾3連/全方位の硬直(ボスごとに違う値なのでボス別に持つ)。 */
  burstRecover: number;
  radialRecover: number;
  /**
   * ★紫の車輪(research/MIMIR_WHEEL.md・社長指示2026-10-02): 体の中心から spokes 本の紫レーザーを放射状に撃ち、ゆっくり回す
   * (溜めで 0→omegaWindup、発射の頭 rampMs で omegaMax、最後の decelMs で 0 へ=慣性)。halfWidth=1本の半太さ。
   * homing=フェーズ2(HP60%以下)だけ、発射中に撃つ追跡弾(赤い二重丸・カウンター可)。
   */
  wheel: {
    windupMs: number; fireMs: number; spokes: number; halfWidth: number; damage: number;
    omegaWindup: number; omegaMax: number; rampMs: number; decelMs: number; recover: number; cdMs: number;
    homing: { startMs: number; burstCount: number; gapMs: number; restMs: number; speed: number; turnRadS: number; homingMs: number; lifeMs: number; damage: number };
  };
}

export const HIDDEN_MIMIR_TUNING: HiddenMimirTuning = {
  common: HIDDEN_COMMON_TUNING, // ★4体で同じ実体(複製しない)
  laser: { damage: 42, shakeMag: 5, recover: withRecoverFloor(900) },
  bite: { windup: 700, recover: withRecoverFloor(800), cdMs: 6000 },
  burstRecover: withRecoverFloor(300),
  radialRecover: withRecoverFloor(500),
  // 隙間: 体の縁(112px)で 2π·112/6−44−28 = 45px。歩いて追いつける半径 104.4/0.42 ≈ 250px(テストで固定)。
  wheel: {
    windupMs: 1500, fireMs: 5000, spokes: 6, halfWidth: 22, damage: 30,
    // cdMs は溜めの頭から数える(溜め+発射≈6.5秒ぶんを含む=撃ち終わってから約13秒)。潰されても CD は残る。
    omegaWindup: 0.10, omegaMax: 0.42, rampMs: 900, decelMs: 600, recover: withRecoverFloor(900), cdMs: 20000,
    // 追跡弾は「3連(間150ms=1振りで3つとも返せる間合い)→休み1300ms」の組。旋回 0.75rad/s=約140px手前から横へ切れば外れる(テストで固定)。
    // 威力はレーザーと同じ(弾をわざと受けて無敵の間にレーザーを横切る、を得にしない)。
    // 社長指示2026-10-02「覚醒後の追尾弾の弾速を上げて、もう少し連射して」: 速さ 170→230 / 2連・休み1500 → 3連・休み1300(5秒で6発→9発)。
    homing: { startMs: 500, burstCount: 3, gapMs: 150, restMs: 1300, speed: 230, turnRadS: 0.75, homingMs: 2200, lifeMs: 5000, damage: 30 },
  },
};

// =================================================================================================
// ヨルムンガルド(jormungand・§6.28-7)
// =================================================================================================
export interface HiddenJormungandTuning extends HiddenSharedHolder {
  /** 3-way扇を5回(=計15発)。1回ぶんの発射は共通の burst 経路に乗る。 */
  burst: { volleys: number; fanSpread: number; gapMs: number; recover: number };
  /** 全方位16発を8回、毎回すこしずつ時計回りへずらす螺旋。 */
  radial: { volleys: number; gapMs: number; spin: number; recover: number };
  /**
   * うねり(近接専用・Phase2限定)。長さ/半幅の既定はトールの払いと同値(§6.28-7で明記された流用)。
   * **別の欄として持つ**(揃っていることは hiddenBossTuning.test.ts が既定値で機械検査する)。
   */
  coil: { windup: number; active: number; recover: number; cdMs: number; range: number; halfWidth: number };
  /**
   * ★弾幕技(research/JORM_DANMAKU.md・社長指示2026-10-02)。導入の叩きつけ→弾幕の台本。
   * 叩きつけ: 段k(1始まり)の命中=開始+windup+(k−1)×interval・判定は**体の矩形を reaches[k-1] だけ広げた矩形**
   * (蛇は横長=円だと脇と先端で逃げる距離が5倍違う。体の形で広げて、どこに居ても同じ距離で逃げられるようにする)。
   * **全段の赤い円が導入の開始で同時に出る**(=段数が予兆)。cdMs=弾幕が終わってから次の導入まで(2種で共有)。
   */
  slam: { windup: number; interval: number; hitMs: number; reaches: number[]; recover: number; cdMs: number };
  /** 口(発射点)=本体中心から向いている側へ dx、上へ dy(ワールドpx)。 */
  mouth: { dx: number; dy: number };
  /** 弾幕A「波と粒の境界」: gapMsごとに arms 方向・角は ω0·t+½α·t² で時計回りに加速。lifeMs=弾の寿命(既定の4秒より長く=画面の端まで届かせる)。 */
  wave: { openMs: number; durationMs: number; gapMs: number; arms: number; omega0: number; alpha: number; speed: number; lifeMs: number; recover: number };
  /**
   * 弾幕B「降り注ぐ星弓」: launchGapMsごとに打ち上げ→flightMsで**体の矩形から rMin〜rMax** へ落ち、外向きに burstCount 発。
   * avoidR=打ち上げた瞬間の相手の位置からこの距離以内には落とさない(足元に予告ゼロで弾が湧かない)。
   */
  rain: {
    openMs: number; durationMs: number; launchGapMs: number; flightMs: number; peakPx: number;
    rMin: number; rMax: number; avoidR: number; burstCount: number; burstSpread: number; speed: number; recover: number;
  };
  /**
   * 弾幕C「凍てつく牙」(§10・HP60%以下): ringGapMsごとに rings 回、**放つ瞬間の相手の位置**を中心に半径 radius の輪で
   * count 本の牙が結晶(formMs)→凍る(holdMs)→時計回りに sweepMs かけて順番に飛ぶ(accMs で speed へ加速)。
   * 偶数番は相手の今の位置、奇数番は相手の動きから読んだ先を狙う。spread=狙いのぶれ(rad)。
   */
  freeze: {
    openMs: number; rings: number; ringGapMs: number; count: number; radius: number; formMs: number;
    holdMs: number; sweepMs: number; accMs: number; speed: number; spread: number; lifeMs: number; recover: number;
  };
}

export const HIDDEN_JORMUNGAND_TUNING: HiddenJormungandTuning = {
  common: HIDDEN_COMMON_TUNING, // ★4体で同じ実体(複製しない)
  burst: { volleys: 5, fanSpread: 0.18, gapMs: 500, recover: withRecoverFloor(500) },
  radial: { volleys: 8, gapMs: 300, spin: Math.PI / 16, recover: withRecoverFloor(900) },
  coil: { windup: 700, active: 220, recover: withRecoverFloor(700), cdMs: 7000, range: 310, halfWidth: 40 },
  // 叩き台(research/JORM_DANMAKU.md §2〜4)。実機で社長が詰める前提。
  // 体の外への届き 90/170/250(体のすぐ脇からでも1段目は 90px 走れば抜けられる=1000msで足りる)。
  slam: { windup: 1000, interval: 650, hitMs: 180, reaches: [90, 170, 250], recover: withRecoverFloor(600), cdMs: 18000 },
  mouth: { dx: 145, dy: -75 }, // 威嚇のシートの口(画で合わせた・縦持ち/引き0.4で実測)
  // 「離れるほど安全」の境目≈口から 300px(粒の横間隔 r·ω·gap が自機+弾の幅 44px+余裕を超える距離・ω≈1.6〜2.2)。
  wave: { openMs: 700, durationMs: 4000, gapMs: 100, arms: 5, omega0: 1.6, alpha: 0.15, speed: 160, lifeMs: 5500, recover: withRecoverFloor(1200) },
  rain: {
    openMs: 700, durationMs: 3600, launchGapMs: 80, flightMs: 1000, peakPx: 170,
    // 社長指示2026-10-02「もう少し手前。密着してれば避けれるくらい」: 200〜560 → 70〜420(体のそば≈50px以内だけが安全)。
    rMin: 70, rMax: 420, avoidR: 120, burstCount: 5, burstSpread: 50 * Math.PI / 180, speed: 115, recover: withRecoverFloor(1200),
  },
  // 輪の隙間 2π·170/20−16 = 37px > 自機28px=凍った牙の間から歩いて出られる(テストで固定)。
  freeze: {
    openMs: 600, rings: 3, ringGapMs: 1200, count: 20, radius: 170, formMs: 350,
    holdMs: 450, sweepMs: 300, accMs: 300, speed: 320, spread: 0.04, lifeMs: 6000, recover: withRecoverFloor(1300),
  },
};

// =================================================================================================
// スカジ(skadi・§6.28-9)
// =================================================================================================
export interface HiddenSkadiTuning extends HiddenSharedHolder {
  /** 氷塊/氷刃 共通の設置前windup(壁時計系=このmsがそのまま実効)。 */
  preWindup: number;
  /** 氷塊バースト(足元へ置いて2秒後に起爆)。telegraphMs は氷結の檻の氷塊にも効く。 */
  ice: { count: number; gapMs: number; telegraphMs: number; recover: number };
  /** 氷の刃(周辺のリング上へ置いて1秒後に発射)。 */
  blade: { count: number; gapMs: number; delayMs: number; ringMin: number; ringMax: number; recover: number };
  /** 氷結の檻(Phase3限定・N+1分割の1箇所だけ空ける)。 */
  cage: { windup: number; recover: number; cdMs: number; ringRadius: number; count: number };
  burstRecover: number;
  radialRecover: number;
  /**
   * ★氷の格子(research/SKADI_LATTICE.md・社長指示2026-10-02): 相手を中心に縦の刃 bands 本 → 取り直して横の刃 bands 本。
   * 覚醒後(フェーズ2以降)は roundsAwake 回くり返す。1段の溜め windupMs の終わりに1回だけ当たる。カウンター不可(紫)。
   */
  lattice: {
    windupMs: number; bands: number; spacing: number; halfWidth: number; damage: number;
    roundsP1: number; roundsAwake: number; recover: number; cdMs: number;
  };
}

export const HIDDEN_SKADI_TUNING: HiddenSkadiTuning = {
  common: HIDDEN_COMMON_TUNING, // ★4体で同じ実体(複製しない)
  preWindup: 450,
  ice: { count: 5, gapMs: 1000, telegraphMs: 2000, recover: withRecoverFloor(600) },
  blade: { count: 7, gapMs: 400, delayMs: 1000, ringMin: 100, ringMax: 180, recover: withRecoverFloor(600) },
  cage: { windup: 1000, recover: withRecoverFloor(900), cdMs: 12000, ringRadius: 180, count: 8 },
  burstRecover: withRecoverFloor(300),
  radialRecover: withRecoverFloor(500),
  // 隙間 96−32=64px(自機28が入る)。抜けるのに要る (16+14)px を静止から慣性つきで歩いて約0.35秒+反応0.25秒 ≤ 溜め0.65秒(テストで固定)。
  lattice: {
    windupMs: 650, bands: 10, spacing: 96, halfWidth: 16, damage: 28,
    roundsP1: 1, roundsAwake: 3, recover: withRecoverFloor(900), cdMs: 16000,
  },
};

// =================================================================================================
// トール(thor・§6.28-10)
// =================================================================================================
export interface HiddenThorTuning extends HiddenSharedHolder {
  /**
   * 旋回。`distPx` の既定は「ハンドガン射程(176)+余白40」=216(社長指示v0.25.1321〜
   * 「ハンドガンが届かないくらいの距離で回る」)。**weaponUtils を import できない葉なので数値を複製し、
   * 一致は hiddenBossTuning.test.ts が機械検査する。**
   */
  orbit: { distPx: number; approachSlack: number; speedMult: number; radiusCorrect: number };
  /** 接近/後退の速さ。既定は PLAYER_BASE_SPEED(87)×0.5=43.5(社長指示「プレイヤーの1/2速度」)。 */
  approachSpeed: number;
  retreatSpeed: number;
  /** たまに後ろへ跳ぶ(攻撃サイクルとは独立の movement flourish)。 */
  backstep: { minIntervalMs: number; maxIntervalMs: number; distPx: number; ms: number };
  /** 旋回中にたまに接線方向へ弾むステップ(緩急)。 */
  orbitStep: { minIntervalMs: number; maxIntervalMs: number; distPx: number; ms: number };
  /** たまに2秒さらに1/2の速度で歩く。 */
  slowWalk: { ms: number; mult: number; minIntervalMs: number; maxIntervalMs: number };
  /**
   * 一閃(2段固定・research/THOR_ISSEN_REWORK.md §1)。
   *  段1 = 無の境地(`issen-nihil`): `nihilMs` の間、半径 `nihilRadius` の**紫の円**を出すだけ
   *        (ダメージ無し・カウンター不可)。この円の中でプレイヤーが近接を振ると**必中一閃**へ飛ぶ。
   *  段2 = 一閃(`issen-windup` → `issen-dash`): 赤い帯 `range`×`halfWidth` の予告 `windup` ののち
   *        `dashMs` で走り抜ける(従来どおりカウンター可)。
   * ★`nihilRadius` は**紫円の絵と必中の引き金域とボットの「振らない」範囲の3つが読む唯一の定数**
   *   (どこにも複製しない=片方だけ動く実装を作らない)。
   */
  issen: { nihilMs: number; nihilRadius: number; windup: number; dashMs: number; range: number; halfWidth: number; recover: number };
  /** 突き(本体は動かず間合いだけ伸びる細い帯)。trackFrac=溜め中の狙い追従(プレイヤー速度比)。 */
  tsuki: { windup: number; ms: number; range: number; halfWidth: number; trackFrac: number; recover: number };
  /** 払い(ロック済みの並行ライン)。 */
  harai: { windup: number; active: number; range: number; halfWidth: number; recover: number };
  /** 飛び掛かり(画面外からの被弾が続いた時の間合い詰め)。 */
  jump: { triggerHits: number; triggerWindowMs: number; windup: number; ms: number; radius: number; recover: number };
  /**
   * 突進(research/THOR_ISSEN_REWORK.md §4・**ミゲル型**)。溜め→直進→斬り抜け→硬直。
   * 斬り抜けのカプセル寸法は**払い(harai)の range/halfWidth を流用**する
   * (ミゲルが `MG_T.harai` を流用しているのと同じ作法。別欄にはしない)。
   */
  dash: { windup: number; moveMs: number; strikeMs: number; recover: number; cdMs: number };
  /** カウンター成立時の後退ジャンプ。 */
  counterLeapMs: number;
}

export const HIDDEN_THOR_TUNING: HiddenThorTuning = {
  common: HIDDEN_COMMON_TUNING, // ★4体で同じ実体(複製しない)
  // ★v0.25.3877: 176→170(ハンドガン射程の社長調整v0.25.3876)に追随して 216→210。
  // この値の意図は「**プレイヤーのハンドガンが届く距離+40**」で、射程を縮めたのに216のままだと
  // 意図が静かに壊れる(トールだけ相対的に遠くなる)。hiddenBossTuning.test.ts の写し検査が捕まえた。
  orbit: { distPx: 210, approachSlack: 60, speedMult: 2 / 3, radiusCorrect: 4 },
  approachSpeed: 43.5,
  retreatSpeed: 43.5,
  backstep: { minIntervalMs: 3000, maxIntervalMs: 6000, distPx: 90, ms: 180 },
  orbitStep: { minIntervalMs: 2500, maxIntervalMs: 5000, distPx: 70, ms: 160 },
  slowWalk: { ms: 2000, mult: 0.5, minIntervalMs: 5000, maxIntervalMs: 9000 },
  // 一閃(2段化・社長指示 2026-08-20 / research/THOR_ISSEN_REWORK.md §1):
  //   紫2000ms(無の境地・社長指示2026-08-27「構えを2秒に変更で」。旧300)+ 赤500ms(旧2400)
  //   = 読み時間 2500ms。半径200pxは**叩き台**(§8-5「そのままで一旦様子見」)。
  //   事実として: 台帳の旧コメントには「半幅80+自機14=94px → 必要900ms」という見積もりがある(v0.25.3461の根拠)。
  //   500msでは帯の外へ走って逃げるのはほぼ不可能=「カウンターで返す技」に寄る、という前提での指定(§8-1裁定済み)。
  // dashMs 280→420・range 310→465(2026-12-03・BOSS_CHARGE_REACH_MULT=距離1.5倍・速さはそのまま)。
  issen: { nihilMs: 2000, nihilRadius: 200, windup: 500, dashMs: Math.round(280 * BOSS_CHARGE_REACH_MULT), range: Math.round(310 * BOSS_CHARGE_REACH_MULT), halfWidth: 80, recover: withRecoverFloor(900) },
  // trackFrac 0.5→0.8(v0.25.4086・社長指示2026-08-30「突きの追従0.8で」)。
  tsuki: { windup: 1100, ms: 180, range: 300, halfWidth: 15, trackFrac: 0.8, recover: withRecoverFloor(600) },
  harai: { windup: 600, active: 220, range: 310, halfWidth: 40, recover: withRecoverFloor(700) },
  jump: { triggerHits: 3, triggerWindowMs: 6000, windup: 700, ms: 360, radius: 70, recover: withRecoverFloor(900) },
  // 突進(新技・§4)。既定は**ミゲルの踏み込みと同値**(ANGEL_MIGUEL_TUNING.dash)=新しい数字を発明しない。
  // 体格も間合いも違うので実機で詰める前提の叩き台。
  // moveMs: 230 ÷ 1.3 ≒ 177(2026-11-30・速さ1.3倍。終点は相手の位置で決まる=距離はそのまま)。
  // ★2026-12-03: 距離1.5倍(終点=起点+(狙い−起点)×BOSS_CHARGE_REACH_MULT=thorDashTarget)に合わせて × 1.5 = 265(速さはそのまま)。
  dash: { windup: 700, moveMs: Math.round(230 / HIDDEN_DASH_BOOST * BOSS_CHARGE_REACH_MULT), strikeMs: 110, recover: withRecoverFloor(800), cdMs: 6000 },
  counterLeapMs: 260,
};

// ---- 既定値(リセット/差分表示用・BOSS_MAKER.md §2-2) --------------------------------------------
// テーブルとは**別のオブジェクト**として焼く(参照を共有すると「リセット」で戻せなくなる)。
export const HIDDEN_COMMON_TUNING_DEFAULTS: HiddenCommonTuning = deepCloneTuning(HIDDEN_COMMON_TUNING);
export const HIDDEN_MIMIR_TUNING_DEFAULTS: HiddenMimirTuning = deepCloneTuning(HIDDEN_MIMIR_TUNING);
export const HIDDEN_JORMUNGAND_TUNING_DEFAULTS: HiddenJormungandTuning = deepCloneTuning(HIDDEN_JORMUNGAND_TUNING);
export const HIDDEN_SKADI_TUNING_DEFAULTS: HiddenSkadiTuning = deepCloneTuning(HIDDEN_SKADI_TUNING);
export const HIDDEN_THOR_TUNING_DEFAULTS: HiddenThorTuning = deepCloneTuning(HIDDEN_THOR_TUNING);
