// **型のみ**のimport(実行時importは発生しない=このファイルの「値を持ち込まない」方針は維持)。
// GHOST-SUBS-FINAL(v0.25.2563): 守護霊が主語ごとに持つサブの状態は「プレイヤーと同じ型」でなければ
// ならない(§2.11追補ドクトリン)。形を書き写すと必ずズレるので、定義元(依存ゼロの純関数モジュール)を
// そのまま指す。utils/molotov.ts・utils/firstAidKit.ts はどちらも import を1つも持たない=循環しない。
import type { MolotovCycleState } from '../utils/molotov';
import type { AcrasielPlan } from '../utils/acrasielScript';
import type { FirstAidKitState } from '../utils/firstAidKit';
import type { MasteryKey } from '../data/mastery'; // 熟練度のキー(依存ゼロの純データモジュール・型だけ)
import type { WeaponSkillKey } from '../data/weaponSkills'; // 武器の熟練度スキルのキー(依存ゼロの純データモジュール・型だけ)
import type { WeaponTechniqueKey } from '../data/weaponTechniques'; // 武器の技のキー(依存ゼロの純データモジュール・型だけ)
import type { AvatarId } from '../data/avatars'; // アバターシステム(試験・第1弾)。依存ゼロの純データモジュール(循環しない)。
import type { BrawlerJuggleFields } from '../utils/brawlerJuggleTypes'; // ★プレイヤーの浮き(research/BRAWLER.md §36-0・型だけ)
import type { BrawlerState, KenkiPrepTex } from '../utils/brawlerTypes'; // サブウェポン「格闘」の状態機械(research/BRAWLER.md・型だけ)
import type { LakeLordFields } from '../utils/lakeLordTypes'; // 湖の主の状態(research/LAKE_LORD.md・型だけ)
import type { SwordLungePlan } from '../utils/swordLunge'; // 剣ボスの踏み込み計画(依存ゼロの純関数モジュール=循環しない)。

// Game state types
/**
 * ★なぜゲームが止まっているか(TEST_HANDOFF/REQUEST-devbridge.md A)。
 * `isPaused: true` を立てる全経路が、対になる理由をここから選ぶ。
 * **遊びの仕様には使わない**(テストブリッジ・診断表示が読むだけ)。
 */
export type PauseReason = 'shop' | 'upgrade' | 'tutorial' | 'eventQuest' | 'storyReturn' | 'result';

export type GameState = 'title' | 'menu' | 'loading' | 'playing' | 'paused' | 'gameOver' | 'victory' | 'returned' | 'ending' | 'exEnding';

// Character class types
export type CharacterClass = 'warrior' | 'mage' | 'rogue' | 'necromancer';

// ステージ開始時の会話イベント1行。speaker: null=通信 / '__voice__'=生存者の声 / '__radio__'=無線ノイズの間 /
// '__class__'=選択中の職業名。ミッションごとに内容/有無が変わる(フリーミッションは空=会話なし)。
export interface IntroLine { speaker: string | null; text: string; holdMs?: number }


/**
 * 刀(一閃)/ワイヤーアンカーの「ロコモーション上書き」状態機械の入れ物。
 * BOT_AND_GHOST.md §2.11補足のドクトリン「写すな、共通化しろ」+ research/GHOST_PARITY_LEDGER.md
 * 裁定2(刀/ワイヤー=共有方式)に従い、**プレイヤーと守護霊が同じ状態を持つ**ための共通型として
 * 切り出した(値・意味・フィールド名は Player に直書きされていた時から一切変えていない)。
 * プレイヤーは Player の一部として直接持ち、守護霊は Summon.ghostDash に持つ。
 * 読み書きの共通部品は src/utils/dashLocomotion.ts。
 */
export interface DashLocomotionState {
  // Katana (刀) sub-weapon dash state. While katanaDashUntil is in the future
  // the player ignores input and travels along the dash direction while
  // invulnerable. The cooldown gates only the next dash — normal movement and
  // the katana auto-slash continue during it.
  katanaDashUntil: number;
  katanaDashDirX: number;
  katanaDashDirY: number;
  katanaDashCooldownEnd: number;
  // 一閃の着地後に動けない硬直(後隙)が切れる時刻。刀・村雨共通。
  // 着地(katanaDashUntil)から KATANA_DASH_RECOVERY_MS の間は移動も次の一閃も不可。
  katanaRecoveryUntil: number;
  // ★燕返しのしゃがみ(research/KATANA_TSUBAME.md §1・社長指示2026-11-22): 燕返しの間、体は一閃で着いた位置に留まってしゃがむ。
  // この時刻(Date.now)まで、一閃の走り(katanaDashUntil)の間でも位置を動かさない。無敵は付かない。絵は `-ready`(しゃがみ)。0/未設定=無し。
  // 一閃の状態機械の一部なので主語ごと(プレイヤー=Player 直付け・守護霊=Summon.ghostDash)に持つ。
  tsubameCrouchUntil?: number;
  // ★一閃の通り道の途中の止め(utils/katanaDashHold・社長指示2026-11-27「真ん中あたりで一瞬止めて」)。一閃を出した瞬間に器を作り、
  // 走りの途中で最初に当たる敵の中心を通る瞬間に止めを始める(空振りは止めない)。止めの間は走らず、走り終わりは止めた分だけ後ろへ延びる。
  katanaDashHold?: import('../utils/katanaDashHold').KatanaDashHold;
  // ワイヤーアンカー(移動系サブ)。装備中は前方に青サークルを常時表示。指離しで「即座に」アンカーを
  // 打ち込み(ワイヤーが表示される)、溜(wirePlantUntil まで)の後に追加タップでアンカー地点へ高速移動。
  // アンカーは一度打ち込むと、プレイヤーが一定距離(WIRE_CLEAR_DIST)離れるか、移動に使うまでそこに留まる。
  // wireAnchorX/Y=打ち込み地点。wireAnchored=打ち込み済みか。wirePlantUntil=溜の完了時刻(Date.now)。
  // wireDashUntil=高速移動の終了時刻。wireDashSpeed=高速移動速度(px/s)。高速移動中は敵接触ダメージ無効。
  wireAnchorX: number;
  wireAnchorY: number;
  wireAnchored: boolean;
  wirePlantUntil: number;
  wireDashUntil: number;
  wireDashSpeed: number;
  // アンカーが敵に刺さった(吸着)場合: その敵ID と、引き寄せ→近接→ノックバックを解決する時刻。
  wireStuckEnemyId: string;
  wireStuckUntil: number;
  // アンカーが敵に刺さった時の大技(引き上げ→垂直斬り下ろし→着地ノックバック)。
  wireSlamEnemyId: string; // 斬り下ろす対象の敵ID('' = 大技なし)。着地でフィニッシュ。
  wireSlamStart: number;   // 引き上げ開始時刻(Date.now)。描画のジャンプ弧の起点。終点は wireDashUntil。
  // スラム発動時(triggerWireAnchorの刺し確定時点)のプレイヤー中心座標。ホップ(下記)の
  // 「スラム起点へ戻る向き」の計算に使う(DEVELOPMENT_LOG v0.25.2487)。
  wireSlamFromX: number;
  wireSlamFromY: number;
  // スラム後ジャンプ離脱(ホップ): 斬り下ろし対象が生き残った(=実質ボス)時だけ、既存の着地処理
  // (斬り下ろし/Lv3爆撃/強制ノックバック)を終えた後に安全圏へ短くホップする(裁定=
  // research/COUNTER_CRIT_LEDGER.md §8)。wireDashUntilとは別枠の専用ミニ移動
  // (movePlayerのwireHopping分岐)。wireHopUntil=0はホップ中でない。
  wireHopUntil: number;
  wireHopTargetX: number;
  wireHopTargetY: number;
  wireHopSpeed: number; // ホップ移動速度(px/s。startWireHopで距離/WIRE_HOP_MSから算出)
}

// Player types
/**
 * ★対人の体勢システム(SAME_ARENA.md §9・社長指示2026-08-26)の状態。プレイヤー(Player.pvpPosture)と
 * 幻影(Enemy.pvpPosture)が同じ形で持つ。ボスの体勢(bossPosture)とは独立——「見えない値」なので
 * 紫ゲージUI・ブレイク報酬などボス用の枝に繋がない。時刻は全て gameTime 基準。
 */
export interface PvpPostureState {
  posture: number;       // 現在値(0..PVP_POSTURE_MAX)。紫中は0、致命/紫明けで満タンへ戻る
  recoveryCap: number;   // 回復上限のラチェット(75/50/25%を割ったらそこまで)
  lastChipAt: number;    // 最後に削られた時刻(回復開始の起点)
  breakUntil?: number;   // 紫(行動不能)の終了時刻。posture>0でこれが立っている間=致命後のdaze
  lockUntil?: number;    // 再ブレイクロック(この間は削れない)
  slowUntil?: number;    // クリ被弾の移動2/3減速の終了時刻
}

export interface Player extends DashLocomotionState {
  /** ★浮かせる攻撃で浮いている(research/BRAWLER.md §36-0・雑魚と同じ規則・高さ/時間/予算は雑魚の値)。浮いている間は動けず攻撃もできない。Date.now。 */
  brAir?: BrawlerJuggleFields;
  /** 守護霊・幻影・分身の主語として作った疑似Player(utils/ghostBuild.resolveGhostBuild が付ける)。本人は undefined。スキル発動の表示を本人だけに出すのに使う。 */
  pseudoActor?: boolean;
  x: number;
  y: number;
  // Velocity (px/s). Movement is smoothed toward the input target so the player
  // has ~0.3s of inertia on starting, stopping, and turning.
  vx: number;
  vy: number;
  // 被弾ノックバック(ジャンプ攻撃などで弾き出される)。Date.now ms 基準。movePlayer が
  // この間は入力を無視して減衰速度で滑らす。
  knockbackUntil?: number;
  knockbackVx?: number;
  knockbackVy?: number;
  /**
   * この吹き飛びの**持続時間(ms)**。未指定=`PLAYER_KNOCKBACK_MS`(従来どおり)。
   * v0.25.2653: 技ごとに押し量を変えられるようにしたので、減衰の割り算もこの値で行う
   * ——ここを共通定数のままにすると、長い吹き飛びで**減衰率が1を超えて初速が跳ね上がる**。
   */
  knockbackMs?: number;
  width: number;
  height: number;
  speed: number;
  // PACING_PUZZLE.md §14-4-2(新死神・着手前監査 重大4/5): movePlayer が毎tick書く「実効移動速度」
  // (px/s・MOVE_SPEED_MULTは含まない=utils/playerMoveSpeed.ts参照)。ダッシュ/ランプ/トラップ頭打ち/
  // PvP減速まで含めた「今まさに動ける速さ」。死神の技「使者」の追尾速度(×1.2)の元になる。
  effectiveMoveSpeed?: number;
  // research/LAB_CRAWLER.md §4(第2版): 歩きの実効移動速度(px/s・MOVE_SPEED_MULTは含まない)。effectiveMoveSpeed から
  // 一時的なダッシュ(ワイヤー/一閃/ホップ)と四神スライドを除いた「今の足の速さ」(スキル・段・装備・リロード込み)。
  // ステージ2の変異塊の追跡速度(×1.1)の元。movePlayer が毎tick書く。
  walkMoveSpeed?: number;
  health: number;
  maxHealth: number;
  experience: number;
  level: number;
  experienceToNextLevel: number;
  weapons: Weapon[];
  // Id of the currently-active gun (the one that auto-fires). The player can
  // hold up to one gun per category plus a melee weapon, and switch between
  // guns via the HUD; an empty pool auto-switches to a gun that still has ammo.
  activeWeaponId: string;
  characterClass: CharacterClass;
  direction: Direction;
  isMoving: boolean;
  invulnerable: boolean;
  invulnerableTime: number;
  /**
   * ★技の無敵(抜ける間だけ無敵=格闘のステップの出始め・5段目の突き抜け・刀の一閃・縮地)。壁時計(Date.now)。
   * 被弾の無敵(invulnerable)と区別するための欄: damagePlayer は sourceId の有無に関わらず `Date.now() < abilityInvulnUntil` なら受けない
   * (被弾の無敵は sourceId 付きの攻撃を敵ごと=iframeBySource でしか見ないため、技の無敵を噛みつき・掴みが素通りしていた)。
   * 幻影の攻撃は今どおり素通り(playerIframeApplies)。点滅などの見た目は今どおり invulnerable/invulnerableTime が持つ(技の側でも一緒に書く)。
   * abilityInvulnAt=その無敵を付けた時刻(神付きの停止明けの時刻ずらしの判定に使う)。未設定=無し。
   */
  abilityInvulnAt?: number;
  abilityInvulnUntil?: number;
  lastDirection: { x: number; y: number } | null;
  /** ★振りの最中・攻撃の後の止まり中に入れた向き(絵は振り返らない)。次の振りの振り始めでこの向きへ振る(utils/facingLock・社長裁定2026-11-27)。未設定=覚えていない。 */
  heldFacingDir?: { x: number; y: number };
  // 照準サークルの慣性付きベクトル(向き×傾き強度, 長さ0..1)。PHILL弾/ワイヤーアンカー/
  // サークル描画はすべてこれに揃える(進行方向ではなくサークル方向へ)。movePlayer が毎フレーム更新。
  aimX: number;
  aimY: number;
  // Counter-on-release state. Releasing the touch opens a brief window
  // during which any incoming hostile projectile is reflected.
  /**
   * ★カウンターが**有効になる**時刻(ms・Date.now基準)。窓は [start, end]。
   * v0.25.3926(社長裁定2026-08-25「振り抜きの最後の200msだけをカウンター取れる時間にすればいい」):
   * 旧実装は振り始めから終わりまで(400ms)ずっと有効だったので、**予告を見て先に振っておけば確実に取れた**
   * (サークル予告の技が特に顕著)。`start = 振り始め + MELEE_WINDUP_MS` にすることで、
   * **刃が実際に出ている間だけ**カウンターが成立する=「見たまんまが当たり判定」がカウンターにも通る。
   */
  counterWindowStart: number;
  counterWindowEnd: number;     // ms timestamp; window is open while start <= now <= this
  /**
   * ★対人の体勢(SAME_ARENA.md §9・社長指示2026-08-26)。プレイヤーと幻影が対称に持つ隠し値。
   * 削りの発生源が対人(幻影戦)にしか無いため、通常プレイでは undefined のまま=1bitも動かない。
   * 全時刻は gameTime 基準(ポーズで止まる)。実装の正本は utils/pvpPosture.ts。
   */
  pvpPosture?: PvpPostureState;
  /**
   * ★bat の掴み(PACING_PUZZLE.md §16-1・社長裁定2026-09-16「つかみは文字通りプレイヤーをつかんで
   * プレイヤーの時間を止めてダメージ」)。この gameTime まで移動・射撃・近接の全部が止まる。
   * `isPvpIncapacitated`(SAME_ARENA §9)と**同じ形**(=時間切れで自動失効・専用の解除経路を作らない)。
   * ★掛けるのは**ダメージが実際に入った時だけ**(combatTick.ts。無敵で弾かれた掴みは空振り=
   * 連続で掴まれない。社長裁定2026-09-16「つかまれた直後から1秒無敵時間あるからいいんじゃない?」)。
   */
  grabbedUntil?: number;
  /**
   * research/LAKE_LORD.md §8-12: 湖の主の突き上げで打ち上げられている間(gameTime)。描画だけの持ち上げ(y は動かさない)・
   * 動けない(grabbedUntil を同じ時刻まで張る)・他の攻撃に当たらない(damagePlayer の入口)。着地(until)で落下の2発目(fallDmg)。
   */
  lakeLaunch?: { at: number; until: number; fallDmg: number; srcId: string };
  /**
   * research/LAKE_LORD.md §9-1: 鞭で湖の主を釣り上げている間(gameTime)。無敵(damagePlayer の入口)・移動と攻撃は grabbedUntil を同じ時刻まで張る。
   * 描画は at からの経過で鞭の線・体の引かれを描く(utils/lakeLordFish)。enemyId=釣っている主。
   */
  lakeFish?: { at: number; until: number; enemyId: string };
  /**
   * ★被弾無敵を「敵ごと」に持つ(社長裁定2026-09-17)。キー=敵のid、値=その敵に最後に食らった Date.now。
   * **同じ敵からの連打は防ぐ / 別の敵からは食らう**=エルデンリングと同じ。
   * 旧は1本の `invulnerable` だけだったので、**敵が10体でも1体でも被弾は8回**(1秒に1発)になり、
   * **敵の数が難度に効いていなかった**(実測2026-09-17)。
   * ★`INVULN_MS` より古い項は書き込みのたびに掃除する(際限なく増やさない)。
   */
  iframeBySource?: Record<string, number>;
  // UNIQUE_WEAPONS.md §17-6b P5: 幻影の火炎放射器で燃えている間(gameTime)。500msごとに burnDpsTick を持続ダメージで削る
  // (敵の延焼と同じく怯まない)。burnSourceId=燃やした幻影(その幻影ごとの被弾無敵・死因の記録に使う)。
  burnUntil?: number;
  burnDpsTick?: number;
  lastBurnTickAt?: number;
  burnSourceId?: string;
  /**
   * ★近接の前隙(社長裁定2026-08-24・SAME_ARENA.md §7): 指を離した時刻(Date.now)。
   * `MELEE_WINDUP_MS` 経過後に **useGameLoop が判定を解決**する。0=前隙中の振りは無い。
   * **カウンターされたら 0 に戻す**(=振りが中断される)。窓・CDは指を離した瞬間に張るので
   * ここには含めない(守りは即応・攻めは約束)。
   */
  pendingSwingAt: number;
  /**
   * ★近接の踏み込み(社長裁定2026-08-24・SAME_ARENA.md §7-4)。前隙の**頭**で
   * `lastDirection` へ短く鋭く滑る。**無敵は付けない**(社長「無敵はつけない。すでにカウンターがある」)
   * =「速く動いて物理的に避ける」であって「すり抜ける」ではない。
   * 減衰は被弾ノックバックと同じ形(初速最大→線形に0)。壁・行ける帯は movePlayer が共通で通す。
   */
  lungeVx: number; lungeVy: number; lungeUntil: number;
  /**
   * ★踏み込みの尺(ms)。未指定=近接の踏み込み(`MELEE_LUNGE_MS`)。被弾反撃の飛び込み(約120ms)だけが書く
   * (減衰を固定の90msで割っていた器へ、`knockbackMs` と同型の持続時間欄を足した)。
   */
  lungeMs?: number;
  /**
   * ★踏み込みの器の形(research/BRAWLER.md §8-2)。未指定/'decel'=従来(初速最大→線形に0)。
   * 'accel'=加速して最大速度のまま当たる(格闘のダッシュ・跳び・飛び蹴り)。
   */
  lungeShape?: 'decel' | 'accel' | 'step' | 'push' | 'tech'; // tech=武器の技(ステップ撃ち・STAY GOLD)の動き: 速さは技の側が毎フレーム書く(加減速は技の側の純関数)=ここでは倍率1のまま。 // step=格闘のステップ(加速→減速・research/BRAWLER.md §12-3)/ push=構えで受けて押される(§12-3d・step と同じ形・向きは変えない・接触の無敵は付かない・スロー中はゲーム内の時間で進む)
  /** ★格闘のヒットストップの間は踏み込みの器の時計を止める(Date.now・この時刻まで速度0で期限を後ろへずらす)。 */
  lungeHoldUntil?: number;
  /**
   * ★格闘の当たりの止め(画面全体を止めない形・社長指示2026-11-14)の反動用。lungeHoldUntil と同じ値の時だけ、止めの間は器の時計を延ばさない
   * (=旧の画面全体の止めと同じく、止めが明けた時刻から反動を始める)。値が違えば今どおり延ばす(ほかの書き手が lungeHoldUntil を書き替えると自然に外れる)。
   */
  lungeHoldFixedUntil?: number;
  /** ★サブウェポン「格闘」の状態(research/BRAWLER.md §5)。格闘を持たない時は未設定のまま。 */
  brawler?: BrawlerState;
  /**
   * ★格闘の当たりを幻影にカウンターされた時刻(gameTime・幻影の gpParriedAt と同じ値)。triggerCounter の幻影の関所が書き、
   * 幻影の制御(phantomTick の consumePhantomParry)が読んで、カウンターされた側の扱い(技の中断+近接カウンターと同じノックバック)を出す
   * (社長指示2026-11-26「格闘技はカウンターされるとノックバックで。」)。
   */
  brawlerCounteredAt?: number;
  /**
   * ★被弾反撃(research/HIT_RETALIATION.md)で被弾の硬直(しゃがみ・移動停止・銃の停止)を打ち切った時刻(Date.now)。
   * `lastHurtAt` 以降の値だけが効く(`utils/playerHurt.isHurtCancelled`)。被弾の段の記録(lastHurtAt)は消さない。
   */
  hurtCancelledAt?: number;
  /** ★被弾反撃の着地(=命中)を解決する時刻(Date.now・0/未設定=待ちなし)と相手のid。縮地の shukuchiStrikeAt と同型。 */
  retaliateStrikeAt?: number;
  retaliateTargetId?: string;
  /**
   * ★対人トラップの効果が切れる時刻(Date.now・0=効果なし)。仕様の正=research/SAME_ARENA.md §3-g。
   * 幻影のトラップに触れた時だけ立つ(**対人のみ**)。効果中は①移動が等倍のみ ②貰うクリ率アップ
   * ③リロード1.5倍 ④サブのCD短縮系が無効。判定は `utils/trapDebuff.isTrapDebuffed()` の1本。
   * 敵側の拘束(`Enemy.rootUntil`)とは**別物**(あちらは gameTime 系・その場に固定)。
   */
  trapDebuffUntil: number;
  counterCooldownEnd: number;   // ms timestamp; cannot open another window until this
  lastCounterSuccessTime: number; // for the success flash effect
  // RE-style resources. Each gun family has a category-specific RESERVE pool
  // (these fields). A gun fires from its own loaded magazine and reloads from
  // this reserve; an empty reserve means no more reloads for that family.
  ammoHandgun: number;
  ammoShotgun: number;
  ammoRifle: number;
  ammoPhill: number; // 研究所専用 PHILL銃のリザーブ弾。共有弾とは別プール。
  ammoGlauncher: number; // ★v0.25.4000(社長指示「グレランは弾を分けて」): グレラン弾の独立リザーブ(旧: ammoRifle共用=v3290を裁定で覆した)。
  // ── 永続育成「強化」の焼き値(research/GROWTH.md v4「★焼き込みの原則」) ──────────────────
  // resetGame が有効段数から1回だけ算出して**Playerへ焼く**。ラン中・リザルトの参照は全てこの
  // 焼き値を読む(store の有効段数の直読みは禁止=「メーター変更は次の出撃から」を機械的に保証する)。
  /** 攻撃力の育成倍率(既定1.0)。skillOutgoingDamageMult と処刑の前掛けが読む。 */
  growthAtkMult: number;
  /**
   * 熟練度の焼き値(research/MASTERY.md v2 §3)。resetGame が保存の段階から1回だけ焼く(出撃の間は変えない)。
   * 育つキーの倍率と `max`(固定 ×1.9)。無い欄=1。読み口は utils/mastery.ts の masteryMultOf。
   * 幻影の疑似プレイヤーでは `{}`。守護霊の疑似プレイヤーは記録した時点の値(記録に欄が無ければ `{}`)(buildPseudoPlayer が上書き)。
   */
  masteryMult?: Partial<Record<MasteryKey, number>>;
  /** 熟練度 `loadout` の倍率(出撃開始時に持っている物の平均・既定1)。 */
  masteryLoadoutMult?: number;
  /**
   * 武器の熟練度スキル(research/WEAPON_SKILLS.md 第2版): 銃キー→解放済みスキル。resetGame が熟練度の段階から1回だけ焼く
   * (出撃の間は変えない)。熟練度を無視する出撃・疑似プレイヤー(守護霊・幻影)は空。読み口は utils/weaponSkills.ts。
   */
  weaponSkills?: Partial<Record<string, readonly WeaponSkillKey[]>>;
  /** 収束が売りの3丁の広がりを今の値のまま使う(疑似プレイヤー・ボット・DPS計測=「収束あり」扱い・utils/weaponSkills.wsSpreadMult)。 */
  weaponSkillsNeutral?: boolean;
  /** 見切り: 最後に弾倉へ1発入れた gameTime(0.3秒に1度まで)。 */
  weaponSkillReadShotAt?: number;
  /**
   * 武器の技(research/WEAPON_TECHNIQUES.md §1): 銃キー→技(熟練度10)。resetGame が1回だけ焼く(出撃の間は変えない)。
   * 熟練度を無視する出撃・疑似プレイヤー(守護霊・幻影)は空。読み口は utils/weaponTechniques.ts。
   */
  weaponTechniques?: Partial<Record<string, WeaponTechniqueKey>>;
  /** 武器の技の再使用: 銃キー→次に溜まる gameTime(銃ごと10秒)。記録が無い銃は溜まっている(出撃開始は全部溜まった状態)。 */
  gunTechReadyAt?: Partial<Record<string, number>>;
  /** 抜き撃ち: 銃キー→次に詰められる gameTime(待ち10秒・銃ごと)。 */
  weaponSkillQuickDrawReadyAt?: Partial<Record<string, number>>;
  /**
   * 守護霊の記録へ写す熟練度(本人がその時点で持っていた段階)。熟練度を無視する出撃のうち、ボットとベンチ以外
   * (練習・幻影の練習・ボスメーカー・ガントレット・チュートリアル等)でだけ resetGame が保存の段階から焼く
   * (焼き値 masteryMult は `{}` のまま=この出撃の与ダメは倍率1)。未設定=焼き値 masteryMult をそのまま写す。
   */
  masteryRecordMult?: Partial<Record<MasteryKey, number>>;
  /** 上と対の `loadout` の倍率(出撃開始時の持ち物の平均)。 */
  masteryRecordLoadoutMult?: number;
  /**
   * ラン内の「攻撃力 +6%」カード(UpgradeOption type='stat'・LEVEL_GROWTH.md §11 代替a)の累積倍率(既定1.0)。
   * 読むのは skillOutgoingDamageMult(合流点)だけ。記録スナップショットには写さない(ラン限り)。
   * 守護霊/幻影の疑似主語では 1 に潰す(本人のラン内バフを他人に乗せない=buildPseudoPlayer と同じ原則)。
   */
  levelAtkMult?: number;
  /** 所持弾薬の実効上限(AmmoTypeの5キー全部・素値=AMMO_MAX。glauncherはrifleと同値)。 */
  growthAmmoMax: Record<AmmoType, number>;
  /** ゴールド獲得の育成倍率(既定1.0)。各付与点が金額の算出行で掛ける。 */
  growthGoldMult: number;
  /** 経験値効率の育成倍率(既定1.0)。gainExperience(付与の唯一の出どころ)が掛ける。 */
  growthXpMult: number;
  // 強化「カウンター受付」の焼き値(ms・社長指示2026-10-28「強化にいれる。0.02で」)。出撃時に1回だけ焼く。欠損=0。
  growthCounterAcceptMs?: number;
  /** DDAの参照HP = profile.maxHp + 育成HP加算(装備HPは含めない)。difficultyScaler の入力。 */
  ddaBaseHp: number;
  /** スコア倍率(社長裁定2026-08-20: メーター1本フルで−0.2・ゴールド系統は数えない・既定1.0)。
   *  リザルトの totalScore と goldScore の両方に掛かる(換金も下げる)。 */
  growthScoreMult: number;
  /** ステージ難度のスコア倍率(社長指示2026-08-20「難易度補正の分、スコアにも。換金にも」)。
   *  難度階段のHP係数の焼き値(S3=1.2〜S6=1.8・他は1.0)。totalScore/goldScore の両方に掛かる。 */
  stageScoreMult: number;
  // Level-up crit bonus [0, 0.30]. Gun shots add this to the weapon's base
  // crit chance; melee uses its weapon crit chance directly.
  critChance: number;
  // Temporary quick-magazine reload buff. While gameTime is below this value,
  // gun shots gain a small extra crit chance.
  quickMagCritUntil: number;
  // Reload state. While reloadEndsAt is in the future the named gun is being
  // reloaded: it can't fire, while movement can be tuned by the reload
  // movement multiplier in the store. 0 / '' when not reloading.
  reloadEndsAt: number;
  reloadingWeaponId: string;
  // 近接スイング演出用タイムスタンプ(Date.now)。描画のみ=スイングの二次モーション(踏み込み/振り抜き)の起点。
  // 0=未スイング。判定・射程には不干渉(renderer が読むだけ)。
  meleeSwingAt: number;
  /** ★武器の技(research/WEAPON_TECHNIQUES.md §5 #5 訂正): 技と同じ離しで出たカウンターの振り(この meleeSwingAt の振り)は、振りの絵・動作を描かない(効果・文字・止めはそのまま)。 */
  meleeSwingHiddenAt?: number;
  /**
   * ★**近接スイングが確定した瞬間の打刻(単位 = `Date.now()` のエポックms)**。
   * research/THOR_ISSEN_REWORK.md §1-3(必中一閃)の引き金**専用**。0=未スイング。
   *
   * `meleeSwingAt` とは**別に持つ**理由(実在確認済み): `markMeleeSwingFx()` は
   * **カウンター成立の演出**からも7箇所で呼ばれる(=カウンターしたら必中一閃が出てしまう)。
   * `counterWindowEnd` も武器庫サークルでショップを開いた時に開く(=振っていないのに引き金が引ける)。
   * よって「**プレイヤーが近接を振った**」だけを表す打刻を1本立てる。
   *
   * 打刻の規則: **プレイヤーの近接スイングが確定する箇所すべて**で `commitMeleeSwing()` を呼ぶ
   * (将来ナイフ系の新武器や新しい振り方を足したら**そこにも打つ**)。呼び出し箇所の件数は
   * `meleeSwingCommit.test.ts` が固定していて、増減すると落ちて人に問う。
   * **時計を混ぜないこと**: 州の残り時間(`bossStateUntil`)は gameTime 系。引き金は
   * 「前フレームから進んだか」の**エッジ**で見る(絶対時刻の引き算をしない)。
   */
  meleeSwingCommitAt: number;
  /**
   * research/AI_HUMANIZE.md §8 裁定済み#16(社長裁定2026-09-02=(a)・打刻を押下基準へ正規化):
   * **「実際に押した瞬間」の打刻(単位 = `Date.now()` のエポックms)**。`meleeSwingCommitAt` と
   * 同じ5経路すべてで**同時に**書く(`noteMeleeSwingPressedAt()`・commitMeleeSwingの直後)。
   * 前隙のある経路(タッチ=`beginMeleeSwing`→`MELEE_WINDUP_MS`後に`triggerCounter`が解決)は
   * **実測の押下時刻**(`swingAt`=`beginMeleeSwing`が打った時刻)を渡す=`meleeSwingCommitAt`より
   * 前隙ぶん早い。前隙の無い経路(PC/マウス直呼びのtriggerCounter・刀一閃・スラッシャー追撃)は
   * 打刻の呼び出し時刻そのもの=`meleeSwingCommitAt`と同じ(差が無い)。
   * **`meleeSwingCommitAt` 自体の意味は変えない**(トールの必中一閃はそちらを見続ける)。
   * この打刻は**コマ記録(habitEpisode.ts)専用の入力**——判定・請求には一切使わない。0=未打刻。
   */
  meleeSwingPressedAt: number;
  /**
   * research/AI_HUMANIZE.md B1(§1-1 ctxHit・記録専用): プレイヤーが最後にダメージを受けた瞬間の
   * gameTime。0=未被弾(そのラン内)。**gameTime系**(meleeSwingCommitAtとは違いDate.now系ではない)
   * =コマ記録側(habitEpisode.ts)がT(州満了時刻・gameTime)との差で「直近2秒被弾」を判定するための
   * 打刻。判定・挙動には一切使わない(damagePlayerの実ダメージ適用箇所で打つだけ)。
   */
  lastDamagedAtGame: number;
  // ★被弾リアクション(社長指示2026-09-16「食らったらノック、怯み、しゃがみ、ストップ」)の
  // **描画専用**打刻。判定・挙動には一切使わない。時計は Date.now 基準。
  // これが立っている間、本体の絵を**しゃがみ(`-ready`)へ差し替える**(変形はしない=社長指示
  // 「歪ませなくていいんじゃない? しゃがみの絵があるから」)。
  lastHurtAt?: number;
  // 被弾の重さの段(0=軽 / 1=中 / 2=重)。しゃがみの尺とヒットストップの長さを引くのに使う
  // (表は `utils/playerHurt.ts`)。**敵の体勢値とは別系統**——プレイヤーは無敵1秒が頻度を守るので、
  // 「出す/出さない」ではなく「どれだけ効いたか」を段で出す(社長裁定2026-09-16)。
  lastHurtTier?: 0 | 1 | 2;
  // B12 スーパーアーマー(utils/superArmor.ts): アーマーで吹き飛び・しゃがみ・移動/銃ロックを防いだ被弾の時刻(Date.now基準)。
  // アーマー時は lastHurtAt を**書かず**これを書く(しゃがみ/ロックの読み手は lastHurtAt だけを見るので自然に素通りする)。
  // 爆風の押し出し(combatTick)が「命中した」を見る旗と、踏ん張りの絵(描画専用)の起点を兼ねる。判定・挙動には他に使わない。
  hurtArmoredAt?: number;
  // B12 見せ方(描画専用・判定には使わない): アーマーで受けた被弾の「弾かれる向き」(攻撃源から離れる単位ベクトル)。踏ん張りの傾き(攻撃の来た側へ傾ぐ)にだけ使う。
  hurtArmoredDirX?: number;
  hurtArmoredDirY?: number;
  // 救急鞄スキル発動演出用タイムスタンプ(Date.now)。描画のみ=払い出しの瞬間に「振り抜きポーズ+鞄を掲げる」
  // 一拍の起点(社長指示v0.25.1656)。0=未発動。判定・射程・払い出しロジックには不干渉(renderer が読むだけ)。
  firstAidPoseAt: number;
  // Level-up modifiers applied to ALL owned guns: magBonus adds to every gun's
  // magazine capacity; reloadMult scales reload time (<1 = faster).
  magBonus: number;
  reloadMult: number;
  // パッシブ(レベルアップ)の累積効果。stunDurationMult=敵気絶時間倍率(初期1)、
  // ammoDropBonus=弾薬ドロップ率への加算(初期0)、scrapMult=スクラップ獲得倍率(初期1)。
  // passiveCounts=各パッシブの取得回数(個別上限の管理)。
  stunDurationMult: number;
  ammoDropBonus: number;
  scrapMult: number;
  passiveCounts: Partial<Record<PassiveType, number>>;
  // Temporary sub-weapon skill test bed. Keys are unlocked by level-up cards;
  // cooldowns are gameTime timestamps, so they pause with the game.
  subWeapons: SubWeaponKey[];
  /**
   * 出撃した時に持っていたサブ(resetGame の runSubs の写し)。刀/村雨を持っても、ここにあるサブは止めない
   * (社長指示2026-11-22「刀装備時も、初期装備サブウェポンは活きで」・subWeaponBlockedByKatana)。
   * 出撃の途中で拾った/買ったサブは入れない。未設定=空扱い。
   */
  startingSubWeapons?: SubWeaponKey[];
  subWeaponLevels: Partial<Record<SubWeaponKey, number>>;
  subWeaponCooldowns: Partial<Record<SubWeaponKey, number>>;
  // 装備スキル(サブウェポンとは別枠のアクティブ能力。最大2)。
  skills: SkillKey[];
  // 装備スキルのレベル(1..3。skills に入っているもののみ。未設定=1)。効果の段階化に使用。
  skillLevels: Partial<Record<SkillKey, number>>;
  // 装備スキルの状態フィールド(状態を持つスキルのみ。全て number・既定0。resetGame で初期化)。
  fireShooterCdUntil: number;  // ファイアシューター: 爆発弾化の裏CD(gameTime)
  reflexCdUntil: number;       // 反射神経: 反撃CD(gameTime)
  // 縮地(SKILL_BUILD_REDESIGN.md §32): 追撃の窓の締め切り(gameTime・0=閉)と、いまの連鎖数(ワープ斬撃の何発目まで出たか)。
  shukuchiWindowUntil?: number;
  shukuchiChain?: number;
  // 縮地のワープ斬撃の受け渡し(1回きり): 押した時に書き、移動処理(movePlayer)が `shukuchiWarpTo` へ移す→
  // 直後にループが `resolveShukuchiStrike` で斬る。`shukuchiStriking` は斬撃の解決中だけ true(撃破が連鎖を伸ばす印)。
  shukuchiWarpTo?: { x: number; y: number };
  // ★居合一閃(research/KATANA_TSUBAME.md §5): 刀の居合の構えの窓でカウンターが成立した瞬間、主の手前へ瞬時に移った記録。
  // 元の位置(中心)とその時刻(Date.now)。描画は元の位置に残像を一瞬出すだけ(判定には使わない)。0/未設定=無し。
  iaiWarpAt?: number;
  iaiWarpFromX?: number;
  iaiWarpFromY?: number;
  /** 居合一閃で貫く主(描画の放射状の流れの中心=当たった点・research/BLUR.md §2-5)。判定には使わない。 */
  iaiWarpTargetId?: string;
  // 居合一閃の走りが終わる時刻(Date.now)。この間は敵の体の箱でプレイヤーを止めない(主を貫いて後ろへ抜ける)。壁・行ける帯は止める。
  iaiRunUntil?: number;
  // ★居合一閃の溜め(utils/katanaIaiCounter.iaiReleaseAt): 成立した時刻(Date.now)・放つ時刻・貫く主。溜めの間は構えたまま止まる(無敵・入力を受けない)。
  iaiHoldAt?: number;
  iaiHoldUntil?: number;
  iaiHoldTargetId?: string;
  shukuchiStrikeAt?: number;      // 押した時刻(Date.now・0/未設定=待ちなし)
  shukuchiTargetId?: string;
  shukuchiStrikeMult?: number;    // この一撃のダメージ倍率(連鎖の上乗せ)
  shukuchiStrikeIndex?: number;   // この一撃が窓の中で何発目のワープ斬撃か(1始まり・予約で書き解決で消す。連鎖の上限の数え)
  shukuchiStriking?: boolean;
  /** ★ナイフ(近接)の連撃(社長指示2026-11-26・utils/knifeCombo): 最後に振った段(1..2・2連撃)と時刻(Date.now)・先行入力の予約の時刻(Date.now・0/未定義=予約なし)。 */
  knifeComboStage?: number;
  knifeComboAt?: number;
  knifeQueuedAt?: number;
  /** ★ナイフのカウンターは1段目だけ・クールダウンは連撃の終わりから(utils/knifeCombo の knifeComboCounterPlan)。 */
  knifeCounterReadyAt?: number;
  knifeComboCounter?: boolean;
  /** ★ナイフの連撃の自分の振りの止め(描画だけ・utils/knifeCombo knifeSwingDrawSince): 当たった時刻(Date.now)と止める長さ(ms)。判定・移動・段の間隔は読まない。 */
  knifeHitstopAt?: number;
  knifeHitstopMs?: number;
  /** ★鞭の3連撃の自分の振りの止め(描画だけ・utils/meleeHitstopTiming): 止める時刻(Date.now・振りの絵の中で先端が当たった敵の中心に一番近い時刻)と長さ(ms)。 */
  whipHitstopAt?: number;
  whipHitstopMs?: number;
  /**
   * ★刀の自分の振りの止め(描画だけ): その振り自身(縮地・被弾反撃の斬り)が当たった時に、どの振りの当たりか(その振りの meleeSwingAt)と止めの長さ(ms)。
   * 体の姿勢は決め(振り抜いて刀が一番伸びた所)で止める。空振り・オート斬り・守護霊・一閃の着地などの当たりでは書かない=出ている振りの体を止めない。
   */
  katanaHitstopSwingAt?: number;
  katanaHitstopMs?: number;
  /** ★スラッシャーの追い打ちの絵(描画だけ・utils/slasherFollowup): 最後に出た追い打ちの時刻(Date.now)と何回目か(1始まり)。 */
  slasherEchoAt?: number;
  slasherEchoK?: number;
  /** ★鞭の3連撃(社長指示2026-11-26・utils/whipCombo): 最後に振った段(1..2・2連撃)と時刻(Date.now)・先行入力の予約の時刻(Date.now・0/未定義=予約なし)。 */
  whipComboStage?: number;
  whipComboAt?: number;
  whipQueuedAt?: number;
  /** ★鞭のカウンターは1段目だけ・クールダウンは連撃の終わりから(utils/whipCombo の whipComboCounterPlan): 次の1段目で窓を開ける時刻(Date.now)・今の連撃が1段目で窓を開いたか。 */
  whipCounterReadyAt?: number;
  whipComboCounter?: boolean;
  benkeiBuffUntil: number;     // 弁慶: crit率バフ終了(gameTime)
  benkeiCdUntil: number;       // 弁慶: 再発動CD(gameTime)
  // 社長指示v0.25.3303 カウンターマスター覚醒(Lv3): カウンター成立後3秒の全攻撃+30%バフ終了(gameTime)。
  // optional=疑似Player(守護霊ビルド)や既存スナップショットに波及させないため(未設定=バフ無し)。
  counterMasterBuffUntil?: number;
  seekerUntil: number;         // シーカー: 半透明化＋通常敵から狙われない 効果終了(gameTime)
  seekerCdUntil: number;       // シーカー: 再発動CD(gameTime)
  // SKILL_BUILD_REDESIGN.md §23: 消費カード5種の発動終了時刻(gameTime)。取得で即座に gameTime+60000
  // へセット(温存不可・延長なし=再取得しても常に60秒に固定)。同時に複数種類が併存可(各自が
  // ノーマル枠を1つ占有)。ゴースト(buildPseudoPlayer)へは持ち越さない(utils/playerBuild.ts参照)。
  consumableScrapUntil: number;      // スクラップブースト: スクラップ入手+50%
  consumableAttackUntil: number;     // アタックドーピング: 攻撃力+20%
  consumableSpeedUntil: number;      // スピードブースト: 移動速度+15%
  consumableXpUntil: number;         // 経験値ブースト: 経験値×1.5
  consumableProtectionUntil: number; // プロテクション: 被ダメージ-30%
  // B10 血の覚醒(research/THEONE_ROUND2.md §3・utils/bloodAwaken.ts が純関数の正本)。
  // bloodMeter=最後に浴びた時点の血の量(0..1・乾きは bloodDryStep が導く=書かない)/ bloodLastGainAt=最後に浴びた時刻(gameTime)/
  // bloodAwakenUntil=覚醒の終わり(gameTime・0=覚醒していない)/ bloodAwakenStartedAt=覚醒の始まり(入りの赤に使う)。
  // 守護霊・幻影の疑似Playerには持ち越さない(withoutBlood)。resetGame で全部 0。
  bloodMeter: number;
  bloodLastGainAt: number;
  bloodAwakenUntil: number;
  bloodAwakenStartedAt: number;
  bloodAwakenEndedAt: number; // 最後に覚醒が明けた時刻(gameTime・0=未)。明けてから BLOOD_AWAKEN_REFILL_LOCK_MS は血が溜まらない
  // 枠光(SKILL_BUILD_REDESIGN.md §21 B5・視覚専用): オーバークロックのCDリセットprocが立った
  // 時刻+800ms(gameTime基準)。判定はsrc/utils/frameLight.tsのoverclockFrameLitへ渡すだけで、
  // この値自体はゲームプレイ(判定・数値)に一切影響しない。既定0。
  overclockLightUntil: number;
  // キャラ固有スキル(characterClass で自動有効。装備スキル枠は消費しない)の状態フィールド。
  scavengerBuffUntil: number;   // スカベンジャー(necromancer): 弾薬取得で銃ダメ+10%(gameTime)
  marksmanMovingSince: number;  // マークスマン(mage): 連続移動の開始gameTime。0=停止中
  heavyGunnerExpBuffUntil: number; // ヘビーガンナー(warrior): 同一攻撃2体以上で爆発範囲+10%(gameTime)
  // MOVEMENT_REWORK.md 仕様1: 速度ボーナスのランプ(src/utils/speedRamp.ts の SpeedRampState を
  // ここへ焼き込む)。movePlayer が毎tick更新。プレイヤーの「入力方向への連続移動」を追跡する
  // marksmanMovingSince と同じ理由でPlayerオブジェクト側に置く(resetGameで一括初期化される)。
  speedRampSustainMs: number;
  speedRampDirX: number;
  speedRampDirY: number;
  // UNIQUE_WEAPONS.md §16-2(バッチB・大型狙撃銃): 連続静止msの蓄積(src/utils/heavySniperCharge.ts)。
  // marksmanMovingSince/speedRampSustainMsと同じ理由でPlayer側に置く(movePlayerが毎tick更新)。
  // 移動した瞬間に0へリセット。武器固有だが「静止しているか」自体はプレイヤーの移動状態なので、
  // 武器の所持有無に関係なく常時追跡する(既存2フィールドと同じ扱い)。
  heavySniperStillMs: number;
  // PHILL銃の狙いサークル(レティクル)の吸い付き。プレイヤー中心からのオフセット(px)＋スナップ中の敵ID。
  // movePlayer が毎フレーム算出 → 描画(pixiScene)と発砲(firePhillShot)で共有。
  phillReticleDX: number;
  phillReticleDY: number;
  phillSnapEnemyId: string | null;
  huntingChargeStartedAt: number;
  huntingCharged: boolean;
  // ★ハンティングの溜まりを使っている一連の動き(社長裁定2026-11-22「全ての武器で一連の動き中は伸ばす」・utils/huntingSequence)。
  // 鞭=一連なし(振るたびに使い切る・research/WHIP_FOLLOWUP.md §8-7) / 刀=オート斬撃→一閃→燕返し。終わったら溜まりを使い切る(格闘は brawler.huntingCombo が持つ)。
  huntingSequence?: 'whip' | 'katana';
  /** 刀: オート斬撃だけで始めた一連の締め切り(gameTime)。この時刻までに一閃が出なければ終わる。 */
  huntingSeqUntil?: number;
  /** 刀: この一連で一閃をもう出したか(2回目の一閃は新しい一連=溜まりは前の一連で使い切る)。 */
  huntingSeqIssen?: boolean;
  // Whip (鞭) sub-weapon charge. Each whip hit increments whipHitCount; at the
  // level threshold whipCharged flips true and the next swing fires a hurricane.
  whipHitCount?: number;
  whipCharged?: boolean;
  // 錬金術: 立ち止まりチャネルの開始 gameTime(ms)。0 = 非チャネル。5秒で召喚。
  alchemyChannelStartedAt?: number;
  // 錬金術の溜めのリズム(research/ALCHEMY_RHYTHM.md)。溜めの間だけ在る(溜めの開始で作り、終わり/中断で消す)。
  alchemyRhythm?: import('../utils/alchemyRhythmTypes').AlchemyRhythmState;
  // ※刀(一閃)の katanaDash*/katanaRecoveryUntil は DashLocomotionState へ移設(守護霊と共有)。
  // 四神舞フリック=盾バッシュ風スライド。shijinSlideUntil が未来の間、入力を無視して
  // shijinSlideDir 方向へ一定速で滑る(movePlayer がダッシュと同様に上書き)。
  shijinSlideUntil: number;
  shijinSlideDirX: number;
  shijinSlideDirY: number;
  // スケーター: skaterStopUntil が未来の間は入力を無視して残速度を
  // 素早く減衰させる(ほんの少し慣性のある急停止)。
  skaterStopUntil: number;
  // スケーター新仕様(社長指示): ダブルタップで「乗車」。乗車中だけ移動3倍＋強慣性。指離しで降車し、
  // 1秒以上乗っていれば進行方向へスケボーを投擲(当たると前方バッシュ=衝撃波+強制ノックバック)。1秒未満は消えるだけ。
  skaterRiding: boolean;     // 乗車中か(=3倍/強慣性を適用)。
  skaterRideStartAt: number; // 乗車開始 gameTime(ms)。降車時に1秒以上か判定。
  // ※ワイヤーアンカーの wire* 状態は DashLocomotionState へ移設(守護霊と共有)。
  // In-run currency. Spent during the current play only.
  straps: number;
  // One-shot revive stock from the in-run vaccine shop item.
  vaccineRevives: number;
  // === 装備システム(レベルアップ報酬) ===
  // 各部位に1つずつ装備。defId は data/equipment.ts の EQUIPMENT のキー(null=未装備)。
  // 死亡で全ロスト(持ち込み含む)。商人帰還/クリア時に1つだけ持ち帰り(localStorage 永続)。
  equipment: EquipLoadout;
  // 装備3点から集計した効果(消費側はここを読む)。装備変更/run開始時のみ再計算。
  // 最大体力は player.maxHealth へ加算ベイクするためここには含めない(二重計上防止)。
  equipBonus: EquipBonus;
  // SKILL_BUILD_REDESIGN.md §28(B7): 血の履帯(blood-treads)の次の棘設置が許可されるgameTime。
  // molotovのcycle/cooldown系と同じ「本人固定」の状態フィールド(0=即設置可)。
  bloodTreadNextAt: number;
}

/**
 * 計測時ビルドの写し(BOT_AND_GHOST.md §2.11 裁定1「攻撃力の基準=計測時のステータス・ビルドを
 * そのまま再現」)。PlayerProfile.snapshot / BossStyleSlot.snapshot / Summon.ghostBuild が持つ。
 * **旧snapshot(maxHealth/speed/levelの3項目)の上位互換**=先頭3つは必須、以降は全て任意
 * (旧プロファイルには無い=欠損可。欠損時の挙動は src/utils/playerBuild.ts のフォールバック規則)。
 * 純データ(localStorageへJSONで載る)なので関数・クラスは入れない。
 */
/** research/BRAWLER_PHANTOM.md: 固有の幻影の種類(今は格闘の人=拳鬼だけ)。 */
export type PhantomUniqueKind = 'brawler';

export interface PlayerBuildSnapshot {
  maxHealth: number;
  speed: number;
  level: number;
  // ---- v0.25.2514(GHOST-BUILD-1)で追加。全て任意=後方互換 ----
  /** 所持銃の武器key(weapons順・近接は含めない)。createWeaponで復元できる安定キー。 */
  gunKeys?: string[];
  /** アクティブ銃(自動射撃していた銃)のkey。 */
  activeGunKey?: string;
  /** 近接武器のkey。 */
  meleeKey?: string;
  skills?: SkillKey[];
  skillLevels?: Partial<Record<SkillKey, number>>;
  equipment?: EquipLoadout;
  /** 集計済みの装備効果(再計算不要でそのまま使えるようにビルドごと保存する)。 */
  equipBonus?: EquipBonus;
  /** レベルアップで積んだクリ率(武器・装備とは別枠の本体値)。 */
  critChance?: number;
  /** レベルアップで積んだ全銃共通の装填数加算。 */
  magBonus?: number;
  /** レベルアップで積んだリロード時間倍率(<1ほど速い)。 */
  reloadMult?: number;
  subWeapons?: SubWeaponKey[];
  /** 出撃した時に持っていたサブ(Player.startingSubWeapons の写し)。刀の排他で止めない側。 */
  startingSubWeapons?: SubWeaponKey[];
  subWeaponLevels?: Partial<Record<SubWeaponKey, number>>;
  /** 計測時のクラス(キャラ固有スキルの評価に使う。絵の選択は従来どおりPlayerProfile.srcClass)。 */
  characterClass?: CharacterClass;
  /**
   * research/GROWTH.md v4(社長裁定Q4「守護霊にも写す」): 計測時の攻撃力育成倍率。
   * 欠損(旧データ)は消費側で 1.0=0段扱い。HPは maxHealth に既に含まれている(追加不要)。
   */
  growthAtkMult?: number;
  /** 計測時の強化「カウンター受付」(ms)。欠損(旧データ)=0。 */
  growthCounterAcceptMs?: number;
  /**
   * 記録した時点の熟練度の焼き値(player.masteryMult の写し)。守護霊の与ダメに掛ける(growthAtkMult と同じ扱い)。
   * 欠損(旧データ)=`{}`。復元は utils/mastery.ts の normalizeMasteryRecord。幻影には掛けない。
   */
  masteryMult?: Partial<Record<MasteryKey, number>>;
  /** 記録した時点の熟練度 `loadout` の倍率(player.masteryLoadoutMult の写し)。欠損(旧データ)=1。 */
  masteryLoadoutMult?: number;
  // ---- 裁定4(PHILL): 撃破ラン中の発射数とヘッドショット数(率はrateへ丸めて保存) ----
  phillShots?: number;
  phillHeadshots?: number;
  /** phillHeadshots / phillShots(0..1)。母数0なら未記録=undefined。 */
  phillHeadshotRate?: number;
  /**
   * v0.25.3271(社長GO「守護霊へのアバター記録」): 記録時に選択していたアバター(視覚のみ・
   * src/data/avatars.ts)。無選択=null。欠損(旧データ)は消費側で null 扱い(非表示・クラッシュなし)。
   */
  avatarId?: AvatarId | null;
}

// 装備部位 / 系統 / ステータスキー。
export type EquipSlot = 'body' | 'arms' | 'accessory';
export type EquipLine =
  | 'protection' | 'mobility'   // 体: 防護系 / 機動系
  | 'firepower' | 'handling'    // 腕: 火力系 / 取り回し系
  | 'crit' | 'ammo'             // アクセ: クリ系 / 弾薬系
  | 'special';                  // 特殊装備(系統に依存しない・3ステ)
export type EquipStatKey =
  | 'maxHealth'   // 最大体力(HP加算)
  | 'moveSpeed'   // 移動速度(割合)
  | 'killGrace'   // KILL猶予(KILLコンボ維持時間の割合延長)
  | 'damage'      // ダメージ(割合)
  | 'fireRate'    // 連射(割合)
  | 'reload'      // リロード時間短縮(正の割合=短縮量)
  | 'critChance'  // クリ率(割合・3%刻み)
  | 'ammoDrop'    // 弾薬ドロップ(割合)
  | 'bloodGain'   // 血のゲージの溜まりやすさ(割合・血の覚醒の加算に掛かる)
  | 'scrap';      // スクラップ(割合)
// 1ステータス分の効果。value の単位: maxHealth=HPポイント、それ以外=割合(0.20=+20%、reloadは短縮量)。
export interface EquipStat { key: EquipStatKey; value: number }
// 静的な装備定義(data/equipment.ts)。
export interface EquipmentDef {
  id: string;        // 安定キー 例: 'body-protection-3' / 'special-arms'
  slot: EquipSlot;
  line: EquipLine;
  tier: number;      // 通常=1..5、特殊=0
  name: string;
  special: boolean;  // 特殊装備(3ステ・レア度非依存)
  stats: EquipStat[];
}
// 装備中の defId(部位ごと)。
export interface EquipLoadout { body: string | null; arms: string | null; accessory: string | null }
// 集計済み効果。中立値: mult=1 / bonus=0。
export interface EquipBonus {
  moveSpeedMult: number;  // 1 + Σ移動速度
  killGraceMult: number;  // 1 + ΣKILL猶予
  damageMult: number;     // 1 + Σダメージ
  fireRateMult: number;   // 1 + Σ連射(実効cooldown = cooldown / これ)
  reloadMult: number;     // Π(1 - リロード短縮)
  critBonus: number;      // Σクリ率(加算)
  ammoDropBonus: number;  // Σ弾薬ドロップ(加算)
  scrapBonus: number;     // Σスクラップ(加算)
  bloodGainMult: number;  // 1 + Σ血の溜まりやすさ(血の覚醒の加算量に掛ける)
}


// Movement direction
export type Direction = 'up' | 'down' | 'left' | 'right' | 'idle';

// Enemy types
/**
 * ボスの狙いの相手(research/ESCORT_TARGETED.md §5)。'player' / 'ghost'(守護霊) / `escort:<EscortSoldier.id>`(進軍NPC)。
 * 文字列のテンプレートリテラル型にしたのは、既存の `aim.side` を素通しで運ぶ約50箇所(hateTarget への書き戻し)を
 * 1行も変えずに3択へ広げるため。相手ごとの分岐が要る所(座標を引く箇所)は bossHate.ts の `escortIdOfSide` で読む。
 */
// 'dog' = research/HERO_DOG.md: 英雄の犬(社長指示2026-10-15「ボスのヘイトにも入れる」)。
// 'hero' = research/MUTANT_HERO.md §3-2: 英雄(変異・中立)。社長指示2026-10-17「(ボスにも英雄を)狙わせる」。
export type HateSideKey = 'player' | 'ghost' | 'dog' | 'hero' | `escort:${string}`;

/** 敵を蹴り飛ばした兵士の記録(兵士の蹴り飛ばし・research/ESCORT_TOSS.md)。時刻はゲーム時間。 */
export interface EscortKickRecord {
  escortId: string;
  soldierIndex: number;
  at: number;        // 蹴りの命中(滑り出し)の時刻
  spoken?: boolean;  // この蹴りの一言をもう言った
}

export interface Enemy {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * ?proj=1 段階6(★#36・research/PERSPECTIVE_PROJECTION.md §3-9o イ): 湧きのフェードインの始まり(gameTime の ms)。
   * 湧いた/同じ id のまま移った最初のフレームに、絵の箱がゲームの画面に掛かっていた時だけ store(utils/projSpawnFade)が付ける。
   * 濃さは projFadeInAlpha(gameTime − これ)。濃さ 0.5 未満の間は ★#38 の「見えていない」。`?proj=0` では付かない。
   */
  projFadeInAt?: number;
  speed: number;
  health: number;
  maxHealth: number;
  damage: number;
  type: EnemyType;
  experienceValue: number;
  lastHit: number;
  // ★直近の被弾で入ったダメージ量(**描画専用**・`lastHit` と同じ瞬間に書かれる・v0.25.4376)。
  // 描画側が**のけぞりの強さ**をこれで決める(`utils/hitFlinch.ts`。社長裁定2026-09-16「0.15から」)。
  // 旧v0.25.4374はチャネル(`'dot'`)で丸ごと除外していたが、量で決める形へ置き換えた。
  // 判定には一切使わない。点滅・跳ね・光は従来どおり `lastHit` を見る。
  lastHitDmg?: number;
  // ★案山子(変異体対策室の練習の的・utils/scarecrow.ts)の揺れ。**描画専用**(判定・移動には使わない)。
  // `scarecrowSwayAt`=今の揺れが始まった時刻(lastHit と同じ時計)/`scarecrowLeanLeft`=傾く向き(未設定=絵の素の向き=左)/
  // `scarecrowSwayFor`=どの被弾(lastHit)まで処理したか/`lastHitDotAt`=持続ダメージ(damageChannel 'dot')で書かれた lastHit。
  // 書くのは store 側(store/scarecrowSway.ts の購読)だけ。描画は読むだけ。
  scarecrowSwayAt?: number;
  scarecrowLeanLeft?: boolean;
  scarecrowSwayFor?: number;
  lastHitDotAt?: number;
  // ★弾が当たった打刻と衝撃(**描画専用**・社長指示2026-10-20「ステージ2のアイドルや塊は撃たれても反応するようにして」)。
  // `shotHitAt` は**打刻された被弾の `lastHit`**(1発の弾)。`shotImpX/Y` はその処理で当たった弾の衝撃(弾の向き×押し戻しの強さ・
  // `utils/shotRecoil.ts`)。`shotHitPx/Py` は弾が当たった点(変異塊の被弾の光の位置)。
  // `shotForceAt` は継続して当たるもの(火炎・光線・金環のレーザー・塊弾の脈)の打刻された被弾の `lastHit`、`shotForceX/Y` は押し続ける力。
  // 書くのは `hasShotRecoil` の型(アイドル・変異塊の代理)だけ。判定・移動には一切使わない。
  shotHitAt?: number;
  shotImpX?: number;
  shotImpY?: number;
  shotHitPx?: number;
  shotHitPy?: number;
  shotForceAt?: number;
  shotForceX?: number;
  shotForceY?: number;
  lastShot: number;
  // ★弾を撃つ前の「花が閉じる」溜めの開始時刻(Date.now基準・`lastShot` と同じ時計)。
  // プラントだけが使う(`utils/plantShot.ts`)。**この間はまだ撃っていない**——閉じ切る
  // (`PLANT_CLOSE_MS`)と同時に撃ち、そこで `undefined` へ戻る。射程から外れたら取り消す。
  // 判定・移動には一切使わない(発射の時刻そのものは従来と同じ=閉じ始めを前倒ししてある)。
  shotWindupAt?: number;
  // V1(3)(FX_GAP_LEDGER.md・社長指示): 接触ダメージが**プレイヤーに実際に入った瞬間**の打刻。
  // 描画専用(レンダラが~180msの「前のめり」変形=被弾しなりの逆位相に使う)。判定・ダメージ・
  // 移動には一切使わない。時計は lastHit と同じ Date.now() 基準。Dir は敵→プレイヤーの角度(rad)。
  lastContactAttackAt?: number;
  lastContactAttackDir?: number;
  // v0.25.3986(社長指示2026-08-27「カウンター取るとエフェクトの絵だけ残っちゃう。全部同じ原因だろう
  // から直して」): この敵のカウンターが**成立した瞬間**の打刻。描画専用(pixiSceneのlatch系が
  // 「着弾前に中断された技の絵」をキャンセルする判定に使う)。判定・ダメージ・移動には一切使わない。
  // 時計は lastContactAttackAt と同じ Date.now() 基準。書き手=damageEnemy(postureImpact='counter')
  // +ミーミルのレーザー直接経路(mimirLaserTrack)。
  lastCounteredAt?: number;
  // Chase velocity (px/s), smoothed toward the heading so enemies have ~0.3s of
  // inertia and curve into turns instead of snapping.
  vx?: number;
  vy?: number;
  // Knockback state. While knockbackUntil is in the future the enemy is
  // pushed by (knockbackVx, knockbackVy) instead of chasing the player.
  // All three are absent on most enemies most of the time.
  knockbackUntil?: number;
  knockbackVx?: number;
  knockbackVy?: number;
  // 戦闘の手触り①(社長指示2026-09-13・utils/combatFeel): プレイヤーの攻撃が入った敵だけ、この時刻まで
  // 位置更新を止める(雑魚60ms/強個体40ms/ボス級は書かれない)。Date.now()基準(knockbackUntilと同じ時計)。
  // 止めている間はknockbackUntilを同じだけ後ろへずらす=止めが明けてから飛ぶ。
  hitStunUntil?: number;
  /**
   * KILL吹き飛び(死体・SKILL_BUILD_REDESIGN.md §26)。KILLされた通常敵(ボス/ネームド/クエスト
   * 対象=getsDramaticDeath系は対象外)を即消滅させず、この時刻(Date.now()基準)まで「死体」として
   * 残す。死体は knockbackVx/Vy/knockbackUntil で攻撃者→敵方向へ50px吹き飛びながらKBスライドのみ
   * 適用される(updateEnemies)。この間、通常のAI/攻撃/索敵/被弾/照準対象選定からは完全に除外する
   * (isCorpse=corpseUntil!==undefinedが唯一の判定)。期限切れで配列から除去される。
   * パニッシャー(スキル)の巻き込み弾(mover)にはなる=死体自身は被害者にならない。
   */
  corpseUntil?: number;
  /**
   * 死体の発射起点(v0.25.3272)。死体の飛びはスローモーション(deltaTime縮小)の影響を受けないよう
   * 実時間の解析積分(起点+方向×距離×ease-out進捗)で描くため、発射時の位置を固定で持つ。
   * KILL!フィニッシュのスロー中に飛距離が縮んで見えた不具合の恒久対策。
   */
  corpseStartX?: number;
  corpseStartY?: number;
  // ★兵士のトス(research/ESCORT_TOSS.md)。兵士の会心で気絶した敵をプレイヤーの手前へ飛ばしている間だけ在る(ゲーム時間)。
  // 敵の更新は死体の直後・他の何より先にこの欄を見て from→to を ease-out で動かす(ノックバックの欄は使わない)。
  // free=気絶していなくても滑り切る(亡霊の指差し=research/WRAITH_MUTANT.md §11・着地しても気絶しない普通の雑魚)。
  escortToss?: { fromX: number; fromY: number; toX: number; toY: number; startAt: number; endAt: number; free?: boolean };
  escortTossLandedAt?: number; // 着地した時刻(ゲーム時間・描画の砂埃/バウンド/気絶の輪のポップの起点)
  // ★刀の切り傷(research/KATANA_TSUBAME.md §4)。一閃・燕返しが当たるたびに+1(最大4)。死ぬか殺陣が出るまで残る。描画は体の上の細い斜めの赤線。
  katanaCuts?: number;
  // ★燕返しの吹き飛び中の血の尾(§1・社長「ノックバックは斬のストップの後、血を吹きながら」)。この時刻(Date.now)まで、押されて動いている間だけ血を吹く。bleedAt=最後に吹いた時刻。
  tsubameBleedUntil?: number;
  tsubameBleedAt?: number;
  // 最後に蹴り飛ばした兵士と時刻(ゲーム時間)。着地で escortToss が消えても残す。蹴り直しで上書き。
  // プレイヤーが窓(ESCORT_KICK_ASSIST_WINDOW_MS)の内に倒したら、その兵士が一言(utils/escortToss.kickAssistShouldSpeak)。
  escortKickBy?: EscortKickRecord;
  /**
   * v0.25.2607(社長裁定): **押し道具(鞭・シールドバッシュ)による押し**の有効期限。
   * ボスは通常の殴り/弾では押されず、このフラグが立っている間だけ押される(updateEnemiesの
   * ノックバック適用ガード)。通常敵はこのフラグと無関係に従来どおり押される。
   * 時刻で自然に切れるので解除処理は不要(押す側の2箇所が knockbackUntil と同じ値を入れるだけ)。
   */
  knockbackShoveUntil?: number;
  // Melee-knockback debounce: an enemy shoved by a counter can't be shoved
  // again until this gameless ms timestamp (damage still applies). Prevents
  // infinite knockback-locking.
  knockbackImmuneUntil?: number;
  /**
   * 押しの頭の「止め」の長さ(ms)と、それを書いた時の knockbackUntil(社長承認2026-11-07・押しの減衰の頭打ち)。
   * 止めの後に押しの速さを ((止め+280)/280)² 倍して、旧「止めの間も滑っていた攻撃中の敵」の距離に全員を揃える。
   * knockbackStopFor が今の knockbackUntil と違えば(=別の押しで上書きされた)使わない。
   */
  knockbackStopMs?: number;
  knockbackStopFor?: number;
  // Stun state (gameTime-based so it survives pauses). While
  // gameTime < stunUntil the enemy stops moving and can be finished with
  // a melee counter for an instant kill.
  stunUntil?: number;
  // Root state from traps. This only stops movement; it does not make the
  // enemy a critical/finisher target.
  rootUntil?: number;
  /**
   * ★全敵共通の「噛みつき」(PACING_PUZZLE.md §12・社長発案2026-08-25)。
   * 台本を始めた gameTime。0/未設定=噛んでいない。区間の判定は `utils/enemyBite.bitePhaseOf`。
   * **敵側の他のタイマー(rootUntil / stunUntil)と同じ gameTime 系**(Date.now と混ぜない)。
   */
  biteAt?: number;
  /** 噛み終わってから次に構えられる gameTime(硬直)。外した敵が即再構えするのを防ぐ。 */
  /**
   * ★踏み込みの**向き**(発火の瞬間に焼く単位ベクトル)。
   * 向きを焼くのは、追尾する踏み込みにすると**横へ避けられなくなる**ため
   * (社長「30PXで反応、30PX移動してくる」=決め打ちの踏み込み)。
   * ★起点は持たない(v0.25.3923): 起点+進捗の**絶対座標**で位置を書くと、
   * 敵の位置を書く他の系(ノックバック/リーシュ/ボスの状態機械)と殴り合って吹き飛ぶ。
   * 踏み込みは**このフレームぶんの増分だけ足す相対移動**で書く。
   */
  biteDirX?: number;
  biteDirY?: number;
  /**
   * ★ゾンビ2連の1発目の向き(社長「推薦で」2026-10-23): 構え(z-red-pause)に**入った瞬間**に狙いへ向けて焼く単位ベクトル。
   * 1発目はこの向きで噛み、噛みの絵=判定の四角もこの向きの前方(後ろの端=ゾンビの前の端)に置く
   * (`biteTelegraph.zombieFirstBiteFxCenter`)=構えの後に真裏・斜め後ろ・真横へ回れば当たらない。
   * 体の左右の向きと反り(pixiScene の構え)・予告の線も同じ値を読む。
   */
  stanceDirX?: number;
  stanceDirY?: number;
  /** 雑魚の技の当たりの中心(=エフェクトの出る点・予告の線の終点)を噛みごとに焼いたもの。`biteTgtAt===biteAt` の間だけ有効(utils/biteFxHit)。 */
  biteTgtX?: number;
  biteTgtY?: number;
  biteTgtAt?: number;
  /**
   * ★§16の技(bat-grab/skel-bite/zombie-double)専用: 踏み込みの**距離**も向きと同じく
   * 発火の瞬間に焼く(PACING_PUZZLE.md §16-A「★踏み込みの終点」・社長指摘2026-09-17
   * 「敵の攻撃が突っ立ってても届かなくなった」)。その場の中心間距離から接触距離を引いた値
   * (上限つき)=`enemyBite.biteLungeDistanceAtFire`。未設定(§12の噛みつき等)は
   * `BiteSpec.lungePx`(固定値)にフォールバックする。
   */
  biteLungePx?: number;
  /** ★中断の逓減(`BITE_CANCEL_DR_MS`)。この gameTime まではノックバックで噛みつきが止まらない。 */
  biteNoCancelUntil?: number;
  biteReadyAt?: number;
  /**
   * ★噛みつき直後の「本当に動けない」硬直の期限(gameTime基準・`BITE_RECOVER_STILL_MS`)。
   * §12の噛みつき(`chaffMove` なし)が正常に決着した時だけ書かれる。プレイヤーの取り分。
   */
  biteRecoverUntil?: number;
  /**
   * ★リッチの転移(§16-B B-5)。`lichWarpAt` = **消え始めた時刻**(gameTime基準)。
   * `lichWarpAt + LICH_WARP_VANISH_MS` で座標が飛び、`lichWarpDoneAt` に**現れた時刻**が入る。
   * どちらも演出の時計であって判定は持たない(消えている間も殴られる)。
   */
  lichWarpAt?: number;
  lichWarpDoneAt?: number;
  /**
   * 飛ぶ前の**足元**。★**予約した時点で焼く**(飛んだ時ではない)——陣は床に寝ているので、
   * 硬直中のノックバックで体が滑っても**陣は動かない**のが正しい(描画専用)。
   */
  lichWarpFromX?: number;
  lichWarpFromY?: number;
  /** 着地した**足元**。出現の陣をここに固定する(体が歩き出しても陣は床に残る・描画専用)。 */
  lichWarpToX?: number;
  lichWarpToY?: number;
  /** 転移が取り消された時刻と、その時点の消える進み(0..1)。等身へ**戻す**のに使う。 */
  lichWarpCancelAt?: number;
  lichWarpCancelFrom?: number;
  /**
   * ★リッチの技「転移噛み」(PACING_PUZZLE.md §16-C・社長確定2026-09-18)。
   * `lichWarpAt/lichWarpTo*` は**流用しない**(B-5専用=退く転移。こちらは詰める転移で別状態・C-3-b9)。
   * `lichBlinkFromX/Y` = 発火した瞬間の敵の**中心**(ワープ元・消える側の描画専用)。
   * `lichBlinkAtX/Y` = 着地点(=攻撃先)の**中心**。発火時に `clampRectToPlayableArea` を通した
   * クランプ済みの点(C-3-a2/3)——赤い予告円の中心にも `isInBiteCircle` の判定にも**同じ値**を使う。
   */
  lichBlinkFromX?: number;
  lichBlinkFromY?: number;
  lichBlinkAtX?: number;
  lichBlinkAtY?: number;
  // PACING_PUZZLE.md §16-7b(雑魚の「詰めさせない技」): いま出している§16の技。undefined=§16の技を
  // 出していない(通常の§12噛みつき・無属性の移動)。★訂正版(§16-7穴2・検収監査A-4): 立つのは
  // 技の頭(bat=b-windup/skeleton=s-crouchの次の踏み込み/ゾンビ=z-lunge-in。biteAtより前)。
  // **消えるのは「中断」(カウンター成立/クリ気絶/死亡/画面外リサイクル)の時だけ**
  // (combatTick.ts の dashParriedEnemyPatch・gameStore.ts の気絶リセット)。
  // ★「正常解決」(combatTick.ts の biteClears=噛みが当たった/外れた)では**消さない**——
  // 技はまだ続いている(硬直・後退・ゾンビ2連の2発目)。技の終わり(後退の終わり)で消し技後CDを
  // 書くのは状態機械の仕事(`chaffMoves.ts` の `endChaffMove`・§16-8b 5〜7)。
  // spec/tint はこのフィールドで「型」ではなく「いま出している技」から引く(enemyBite.ts 参照)。
  // ★'lich-blink'(§16-C「転移噛み」): §16の技と同じ経路(spec/tint/中断)に乗せて実装したが、
  // `CHAFF_MOVE_TYPES` には**入れない**(枠(同時2体)の対象にしない・抽選に混ぜない=lich専用経路)。
  chaffMove?: 'bat-grab' | 'skel-bite' | 'zombie-double' | 'lich-blink';
  // 技の開始 gameTime。赤い拍(進捗0..1)の出どころ=biteAt より前(溜めの前・構えの終わり)から要る場合がある。
  chaffMoveAt?: number;
  // 技後CD(gameTime)。この時刻まで次の技へ入れない。「同時に構えられる2体」の枠の導出もこれを見る。
  // ★後退の相(s-recover/s-retreat)は「技の続き」として扱うので、後退の終わりから数える(§16-7b)。
  chaffMoveCdUntil?: number;
  // ゾンビの構えの赤2回点滅の錨(gameTime ms・2026-10-14)。構えに入る時に「固まる瞬間」を先に焼く(未来の時刻でよい=その時まで点かない)。
  chaffBlinkAt?: number;
  // bat: 円の中心(プレイヤー座標を一次遅れで追った点。生の座標だと「ロックオン軌道」になる)。
  // skeleton(s-arc): 弧を組む軸(弧の頭で発火距離以内に収め、以後は骸骨の歩く速さまでしか生のプレイヤーへ寄らない
  // =`chaffMoves.skeletonArcAnchorStart/Step`)。
  chaffOrbitCx?: number;
  chaffOrbitCy?: number;
  // skeleton専用: どちら側(添字由来)へ回り込むか。具体の意味づけは実装側(§16-2)で定める。
  chaffArcSide?: boolean;
  // bat/skeleton: 間合いに入り技後CDも明けているのに枠(同時に構える2体)が取れずに待ち始めた gameTime。
  // 待ちすぎた個体は次の空き枠を近い個体より先に取る(`chaffMoves.CHAFF_SLOT_WAIT_MAX_MS`)。
  chaffSlotWaitSince?: number;
  // ★ゾンビ専用(§16-3zクリエイティブ監査#3): z-recover(硬直)が明けた瞬間のgameTime。
  // 硬直明けの一歩目に「0→満速の1フレーム段差」が出ないよう、歩行速度をこの時刻からの経過msで
  // 滑らかに立ち上げる(`chaffMoves.ts` の `zombieRecoverWalkRampMul`)。
  zombieWalkRampAt?: number;
  // Visual-only lift reaction for boss melee finisher-grade hits.
  liftUntil?: number;
  /** ★格闘の4段目の浮かせ(research/BRAWLER.md §7-10)の始まり(Date.now・絵だけ=判定は地面のまま)。 */
  brawlerLiftAt?: number;
  /** ★格闘のヒットストップの間の小刻みな震え(Date.now・絵だけ=判定は動かない・§2-4)。 */
  brawlerShakeUntil?: number;
  /**
   * ★空中の敵に弾が当たった時の、その敵だけの止め(社長指示2026-11-12・utils/airShotStop)。Date.now。
   * 止めの間は位置・AI が止まり、浮き・押しの時計が経過ぶん後ろへずれる(airShotStopShifted=この止めで既にずらした ms)。
   */
  airShotStopAt?: number;
  airShotStopUntil?: number;
  airShotStopShifted?: number;
  /** 震える向き(単位・当てた方向)。 */
  brawlerShakeDx?: number;
  brawlerShakeDy?: number;
  /** ★格闘の決め技の震えの幅の倍率(research/HITSTOP.md §7・抉り打ち=×1.6)。brawlerShakeAmpUntil が brawlerShakeUntil と同じ値の時だけ効く(utils/brawlerFinishStop)。 */
  brawlerShakeAmp?: number;
  brawlerShakeAmpUntil?: number;
  /**
   * ★押しの距離の上限(research/HITSTOP.md §7・案C=決め技の止めの延長で押しが端数の分だけ遠くへ飛ばないように)。knockbackCapFor が knockbackUntil と
   * 同じ時だけ効く(後から別の押しが書かれたら外れる)。knockbackTravelPx=その押しで動いた距離。
   */
  knockbackCapPx?: number;
  knockbackCapFor?: number;
  knockbackTravelPx?: number;
  /**
   * ★ナイフ・鞭・刀の当たりが書いた震えの印(research/HITSTOP.md・Date.now)。brawlerShakeUntil と同じ値の時だけ近接の決まり
   * (地上の敵は横だけ・引いたズームで大きく=utils/hitShake)で描く。格闘・空中の弾の震えは書かない=今のまま。
   */
  meleeShakeUntil?: number;
  /** 近接の震えの幅の倍率(鞭の先端の当たり=×1.3・utils/hitShake WHIP_TIP_SHAKE)。未設定=1。 */
  meleeShakeAmp?: number;
  /** ★格闘の締めで大きく吹き飛ばされた時刻(Date.now・足元に地面を擦る砂埃の尾を描く・§2-4)。 */
  brawlerBlownAt?: number;
  /**
   * ★格闘の食らいの固まり(research/BRAWLER.md §11・§19)。この塊の時計は Date.now(hitStunUntil と同じ)。
   * brHoldUntil=この時刻まで食らいの動作だけ(移動・噛みつき・技の開始をしない)。壁時計の固まり=秘奥義の間の止め(§17)・秘奥義の1発・ボス級の当たりの止め。
   *   ※つながりの確定の固まり(§19-3)は下の brLockUntil(gameTime)。固まっているかは utils/brawlerCombo.brawlerHeldNow が両方の時計を見る。
   * brComboStart/At=その敵への格闘の当たりの流れの始まりと最後の当たり(700ms×係数 当たらなければ流れは切れる)。
   * brNoHoldUntil=ダウンの着地の後、固まらない時刻。
   * (振り払い=殴られ続けた敵の反撃の数え・brRevengePending・brRevengeAt と相 'br-revenge' は撤去・社長指示2026-11-11。今の brComboHits は別物=下の「つながっているコンボの数」。)
   * (旧の brComboPenalty・brComboMoves=減衰と同じ技の罰の欄は §19 で撤去。)
   */
  brHoldUntil?: number;
  /**
   * ★確定の固まり(research/BRAWLER.md §19-3・utils/brawlerCombo の BrawlerLockFields)。**時計は gameTime**(プレイヤーの段・技と同じ時計)。
   * brLockUntil=確定の固まりの終わり。brLockHits=このコンボで固まりを書いた当たりの数(§20・コンボの減衰。undefined=コンボの外)。
   * brLockNoHoldUntil=コンボが終わった後の固まらない時間の終わり(ボス級・強個体)。
   */
  brLockUntil?: number;
  brLockHits?: number;
  brLockNoHoldUntil?: number;
  /** つながっているコンボの数(表示だけ・research/BRAWLER.md §23)。動く間を与えずに当て続けた回数。動けるようになったフレームで消す(当たる時と読む時にも「いま動けるか」を見る)。 */
  brComboHits?: number;
  /** 踵落としを地上で受けた時刻(Date.now)。絵が沈んで戻る合図(描画だけ・research/BRAWLER.md §29)。 */
  brHeelAt?: number;
  /**
   * ★空中投げで投げられて飛んでいる最中(research/BRAWLER.md §34-3・§34-6 #5)。fromX/fromY=投げた時の左上・toX/toY=着く所の左上(投げた瞬間の投げ先の位置へまっすぐ)・
   * at=投げた時刻・ms=飛ぶ長さ(Date.now)。飛んでいる間は行動しない・他の当たりを受けない(brThrown)。着いた所・壁や帯の縁に当たった所で爆撃。
   */
  brThrow?: { fromX: number; fromY: number; toX: number; toY: number; at: number; ms: number };
  /** 投げられて飛んでいる印(当たり判定から外す=isUntouchable)。着いて爆撃した時に消す。 */
  brThrown?: boolean;
  /**
   * ★鞭で絡め取られている(振り回し中・投げられて飛んでいる最中・research/WHIP_FOLLOWUP.md §8)。立っている間は位置を振り回しの式だけで決め(敵の更新は動かさない)、
   * 攻撃・接触はせず、ほかの当たり・狙いを受けない(isUntouchable)。着弾・放した時に消す。状態の本体は store の GameState.whipSwing(プレイヤー)/ whipSwingGhosts(守護霊ごと)。
   */
  whipHeld?: boolean;
  /** ★投げられて飛ぶ間の回り(絵だけ・監査 B15・utils/brawler の brawlerThrowSpin)。at=投げた時刻・ms=飛ぶ長さ・dir=回る向き(±1)・hitAt=ぶつかった時刻・endAt=爆撃の時刻(どれも Date.now)。 */
  brThrowSpin?: { at: number; ms: number; dir: 1 | -1; hitAt?: number; endAt?: number };
  /** ★スープレックスの投げ越し(絵だけ・相手ごとに持つ=続けて別の相手を投げても上書きされない・倒れても叩きつけた所に残る)。at=反りの始まり(gameTime)・(mx,my)=着地点までのずれ。 */
  brSuplexSwing?: { at: number; mx: number; my: number };
  /** 秘奥義の間の「画面内の敵を止める」が brHoldUntil に書いた値(research/BRAWLER.md §17)。終わりに、その値のまま残っている時だけ解く。 */
  brSecretHoldUntil?: number;
  brComboStart?: number;
  brComboAt?: number;
  brNoHoldUntil?: number;
  /** ★格闘の浮かせ追撃(research/BRAWLER.md §12-1・utils/brawlerCombo の BrawlerJuggleFields)。時計は Date.now。絵だけの高さ(判定は地面のまま)。 */
  brLiftMs?: number;
  brLiftPeak?: number;
  brLiftFrom?: number;
  brLiftN?: number;
  brLiftUntil?: number;
  brLiftLand?: boolean;
  /**
   * ★§13(社長指示2026-11-09「技も止めたいが…ハメ殺せるのはやめたい」「空中コンボが繋がるような仕組み」)。時計は Date.now。
   * (旧の brTechHoldKey/Used=溜めの止め予算の欄は §19 で撤去。)
   * brFlowHits=この流れで受けた格闘の当たり数(ダメージ補正用・秘奥義は数えない)。
   * brLiftBudget=いまの浮きで残っている拾える回数。brLiftDown=予算切れ・締めでダウン中(着地まで拾えない)。
   * brBounceCombo=地面バウンドを使った流れ(brComboStart の値)。brLiftDropMs=バウンドの落ちる区間の長さ(弧の頭)。
   */
  brFlowHits?: number;
  brLiftBudget?: number;
  brLiftDown?: boolean;
  /** ボス級: 気絶・紫の間に地上から浮かせたコンボ=軽い重さのまま着地まで(社長裁定2026-11-11・research/BRAWLER.md §25)。 */
  brLiftLight?: boolean;
  brBounceCombo?: number;
  brLiftDropMs?: number;
  /** ★浮きの弧の形(research/BRAWLER.md §14・社長「浮き入れよう。落ちてくるのを爆発のは少しゆっくりに」)。'blast'=爆発で浮いた弧(上り15%・漂い20%・落ち65%)。無し=格闘の弧。 */
  brLiftShape?: 'blast' | 'throw' | 'whip';
  /** ★鞭の浮きの弧の配分(brLiftShape='whip' の時だけ・research/WHIP_FOLLOWUP.md §7)。上り・漂いの割合と上りの動き方(継ぎ足しで漂いが伸びる)。 */
  brLiftArc?: { rise: number; hover: number };
  /** ★落ちる部分の時間の倍率(utils/brawlerCombo の brawlerFallK・社長裁定2026-11-13)。地上から打ち上げた1回目は遅く、空中で拾うたびに速く。無し=1。 */
  brLiftFallK?: number;
  /** ★爆発の浮き(§14): 今の空中が始まった時刻・爆発では浮かない窓の終わり(着地から、浮いていた時間と同じ長さ)。Date.now。 */
  brBlastAirSince?: number;
  brBlastNoLiftUntil?: number;
  /**
   * ★止めで遅らせた打ち上げ(社長指示2026-11-27「上がる方も止めて」・utils/brawlerJuggleTypes と同じ欄)。遅らせた長さ(ms)と、遅らせた後の弧の始まり(=brawlerLiftAt の名札)。
   * 格闘の当たる高さの帯・空中か地上かの判定だけが、遅らせる前の弧の時計で読む(utils/brawlerHitHeight・brawlerJudgedAirborne)。
   */
  brLiftRiseStopMs?: number;
  brLiftRiseStopAt?: number;
  // Spawn bookkeeping for the enemy-cap culler. Scripted-wave enemies get
  // a short grace period before they become eligible for culling so big
  // set-piece hordes aren't deleted the instant they appear.
  spawnedAt?: number; // gameTime ms when spawned
  isWave?: boolean;
  // PACING_PUZZLE.md §17(ウェルカム台本): この敵はステージ入りの関門(ウェルカム)台本の個体。
  // §17-12-e(サークル化)以降は保護の実体を持たない(fromEventが上限カリング/画面外回収を担う)。
  // 「段を倒し切ったか」を数えるためだけの印として残す(§17-12-e「isWelcomeのフィールド自体は残す」)。
  isWelcome?: boolean;
  // 囲い系イベント(アリーナ/ミニボス)で湧いた敵。終了判定(全滅)とカリング保護に使う。
  fromEvent?: boolean;
  // 救助イベントの攻撃者: この survivor の id を狙う(updateEnemies の retarget 分岐で参照)。
  escortTarget?: string;
  /** ステージ2: 資料を拾った後の逃走経路に置いた雑魚(utils/labSpawn.labEscapeRouteSlots)。画面外の置き直し・上限の間引きで消さない(塊には食べられる)。 */
  escapeRoute?: boolean;
  /** ステージ2: 塊の叩き潰しの登場の生け贄(research/LAB_CRAWLER.md §11)。k=何番目・used=発火済み(もう発火しない)・active=場面の最中(AI・接触ダメージ・狙いを止め、位置は labBaitTick が書く)・charging=走っている間(描画の突進の土煙・歩幅)。 */
  labBait?: { k: number; used?: boolean; active?: boolean; charging?: boolean };
  // プレイヤーが近接ダメージを与えた敵=以後プレイヤーを狙う(救助の survivor 狙いから切替。社長指示)。
  meleeAggro?: boolean;
  /**
   * ★技に入る前のためらい(research/ENEMY_HESITATION.md・utils/enemyHesitation.ts)。aiPhase は使わない。
   * hesKind=旋回/様子見/後退、hesUntil・hesStartAt=gameTime 系、hesStartNow=Date.now 系(実時間の打ち切りと比べる)、
   * hesDirX/Y=動く向き(単位)、hesPeak=速さの山(px/s)、hesOwed=次に技に入る条件を満たしたら必ず技(2回続けて迷わない)。
   */
  hesKind?: 'strafe' | 'watch' | 'backstep';
  hesUntil?: number;
  hesStartAt?: number;
  hesStartNow?: number;
  hesDirX?: number;
  hesDirY?: number;
  hesPeak?: number;
  hesOwed?: boolean;
  // Difficulty metadata. Time and distance from the game origin both feed this
  // at spawn time. rank はトレジャー抽選に使用、multiplier は強さ(HP/ダメ)に乗る。
  distanceZone?: number;
  difficultyRank?: DifficultyRank;
  difficultyMultiplier?: number;
  // 色付き(影の色)個体。距離が離れると確率で付与され、色ごとに難易度倍率が上がる(青<紫<赤)。
  // 見た目の本体は同じで、足元の影だけが色づく(装飾は廃止)。ジャイアント/死神/特別敵には付かない。
  colorTier?: EnemyColorTier;
  // PACING_PUZZLE.md §5.14 M13: この個体が現在の宿敵(ネームド)インスタンスか。同時1体まで。
  // HP/与ダメ/サイズは湧き時に既に倍率反映済み(このフラグは表示(tint+名前)専用)。
  isNamed?: boolean;
  // 二人組クエストの強制目標「特定変異種」個体(EVENT_QUEST_DESIGN.md)。宿敵と同じ見た目強化
  // (金tint+名前+倍率)だが宿敵システム(namedFoe)とは別管理=討伐処理を混線させない。
  // カリング/リサイクル/イベント一掃の対象外(討伐が条件のため消えてはいけない)。
  questTarget?: boolean;
  questName?: string; // questTarget の頭上表示名(宿敵と同じ神話名プールから抽選)
  // ★finishKillOnly(旧§5.21-追補4「フィニッシュ以外では死なない」)は v0.25.3329 で削除
  // (v0.25.1574のゲート1台本改定以降どこも設定しておらず死んだ旗だった。社長指示「使ってないはずなので削除」)。
  // DISTRIBUTION_REDESIGN.md①: 台本シーンのfeatured床(FEATURED_MIN_AREA_WEIGHT)で、本来その
  // エリアでは出現しない型が選ばれた時に立つ。距離リサイクルの「エリア不適合→強制回収」を免除する
  // (免除しないとシーンで出した直後に5秒で消される=ghost消失バグと同型の再発)。画面外に離れた時の
  // 通常回収(OFFSCREEN_RECYCLE_MARGIN)は従来どおり効く=シーンが終われば自然に掃ける。
  sceneSpawn?: boolean;
  // 制圧イベント: この敵がどの拠点の攻撃者か(baseSites[].id)。未設定=通常敵。
  baseId?: string;
  // 死神(深奥リスク)システム: 完全出現してプレイヤーを追う死神本体(=isTerminalReaper・enemyUtils.ts)。
  // PACING_PUZZLE.md §14-4(v0.25.4004〜): 撃破escalationの追加個体にも立てる(旧仕様は主個体のみで、
  // 追加個体が距離リサイクル除外から漏れる既存バグがあった=isTerminalReaper述語への集約で是正)。
  reaperChaser?: boolean;
  // 回り込みワープの描画フェード(1=不透明 / 0=透明)。消える→テレポート→出る を 0.5s ずつで演出。
  // ※死神本体自身のワープは§14-4で廃止(直進+旋回に置換)。このフィールドは他ボスの警戒ワープ
  // (カウンターワープ等・useGameLoop「boss.reaperWarpAlpha」)が引き続き共有する汎用フィールド。
  // §14-4-3(使者・hangedman): 出現時のフェードイン(materializing)にも流用する(0→1・叩き台)。
  reaperWarpAlpha?: number;
  // PACING_PUZZLE.md §14-4-3(使者/hangedman): この使者個体を召喚した死神本体のenemy id。
  // 召喚主が死亡/消滅すると、この summonerId を持つ使者は全員まとめて消える(叩き台)。
  summonerId?: string;
  // PACING_PUZZLE.md §14-4-3(補修バッチA-3・囲み配置): この使者が占める囲みスロット(0〜rp2max-1)。
  // スロットの角度は固定(波ごとのringOffset+スロット/最大数)なので、死亡→即補充されても
  // 同じ角度へ出直す=常に円周上に散った配置を保つ(旧実装は毎回ランダム1点だったため5体が偏っていた)。
  reaperSlot?: number;
  // 特殊AI(犬型=突進 / パンプキン=ジャンプ攻撃)の状態機械。すべて gameTime(ms)基準。
  //  werewolf: undefined→'windup'(減速)→'charge'(2倍速で aiTarget へ突進)→cooldown。
  //  pumpkin : undefined→'crouch'(縮みながら3秒溜め)→'jump'(1秒でaiTargetへ着地)→'recover'(1秒停止)。
  //  zombie  : 近接範囲に入ると 'zpause'(1秒停止)→'zrush'(2秒間2倍速)→範囲内なら 'zpause' を繰り返す。
  //  giantbat(M51新スクリプト・PACING_PUZZLE.md §6.26): 'g-' 接頭辞の専用値を使い、他タイプの
  //  windup/charge/crouch/jump/recover とは別名にして混線を避ける(?giantscript=0で旧値へ戻す)。
  //   g-stomp-windup/g-stomp-recover = 踏み鳴らし(密着)
  //   g-sweep-windup/g-sweep-active/g-sweep-recover = 薙ぎ払い(Phase2限定・近)
  //   g-jump-windup/g-jump-air/g-jump-recover = 飛び掛かり(改訂)
  //   g-dash-windup/g-dash-charge/g-dash-recover = 突進(改訂)
  //   g-bolt-windup/g-bolt-recover = 咆哮弾(改訂)
  //  M66(PACING_PUZZLE.md §6.26-11・stage-1/3/4/5限定): ステージ固有の独自技(Phase1〜)+大技(Phase2〜)。
  //   g-bite-windup/g-bite-hold/g-bite-active/g-bite-recover     = 噛みつき(stage-1・独自技。holdは
  //     固定350msの"間"=学習装置①。帯を出したまま静止し続ける専用フェーズ)
  //   g-slam-windup/g-slam-active/g-slam-recover                 = のしかかり(stage-1・大技)
  //   g-glide-windup/g-glide-active/g-glide-recover               = 滑空薙ぎ(stage-3・独自技。二撃目は
  //     状態を持たずgiantDelayedHitsの遅延キューで管理=学習装置①)
  //   g-dive-windup/g-dive-recover                                 = 急降下(stage-3・大技。windup中は
  //     本体を場外へ退避=「無敵ではなく居ない」。着弾は瞬時)
  //   g-quad-windup/g-quad-charge/g-quad-breath-windup/
  //   g-quad-breath-active/g-quad-recover                          = 三連突進→氷の横薙ぎ(stage-4・独自技。
  //     windup/chargeを3回反復=学習装置③。gQuadIndexで周回)
  //   g-nova-windup/g-nova-active/g-nova-recover                   = 氷結波(stage-4・大技。輪が広がる
  //     継続判定=giantActiveHitで1回だけ命中させる)
  //   g-wing-windup/g-wing-active/g-wing-recover                   = 翼撃(stage-5・独自技。三拍目は
  //     giantDelayedHitsの遅延キューで管理=学習装置①)
  //   g-sweepbeam-windup/g-sweepbeam-active/g-sweepbeam-recover     = 掃射(stage-5・大技。回転帯の
  //     継続判定=giantActiveHitで1回だけ命中させる)
  //  M67(PACING_PUZZLE.md §6.26-12・stage-7のグレン限定): グレン専用の新技4つ。
  //   g-talon-windup/g-talon-recover                               = 血の爪痕(talon・Phase1〜。
  //     3本の爪痕はgiantDelayedHitsの遅延キューへwindup開始と同時に積む=置いた瞬間0ダメージ、
  //     固定900ms後に爆ぜる。windupにはactiveが無い=recoverへ直結)
  //   g-boon-windup/g-boon-recover                                 = 血の弧(boon・Phase1〜。5個の
  //     T5遅延円もwindup開始と同時に積む。爆ぜた後はfloorUntilまで床として残り、接触ダメージが続く
  //     =combatTick.tsのapplyGlenFloorDamageが毎フレーム判定)
  //   g-reach-windup/g-reach-recover                                = 伸びる触手(reach・Phase1〜。
  //     immediate単発カプセルヒット=bite/slamと同型。activeはactive時間の見た目のみ)
  //   g-nihil-chant1/g-nihil-chant2/g-nihil-chant3/g-nihil-recover  = 虚無の三唱(nihil・大技・
  //     Phase2=HP60%〜。3つの明示ステートを固定シーケンスで遷移=学習点④「数える」。予告SEの
  //     エッジ検知(aiPhase文字列の変化)がそのまま3回のパルスになる。T5大円(半径260)は
  //     chant1開始時にgiantDelayedHitsへ1件だけ積み、fireAt=3唱ぶんの合計時間で自動的に
  //     chant3終了と同時に爆ぜる)
  aiPhase?: 'windup' | 'charge' | 'crouch' | 'jump' | 'recover' | 'zpause' | 'zrush' | 'scream'
    | 'g-stomp-windup' | 'g-stomp-recover'
    | 'g-sweep-track' // §15追尾相パイロット(sweep限定): 歩いて詰めながら照準が慣性追尾→ロックで現行windupへ
    | 'g-sweep-windup' | 'g-sweep-active' | 'g-sweep-recover'
    | 'g-jump-windup' | 'g-jump-air' | 'g-jump-recover'
    | 'g-dash-windup' | 'g-dash-charge' | 'g-dash-recover'
    | 'g-bolt-windup' | 'g-bolt-burst' | 'g-bolt-recover'
    | 'g-trijump-windup' | 'g-trijump-air' | 'g-trijump-recover'
    | 'g-bite-windup' | 'g-bite-hold' | 'g-bite-active' | 'g-bite-recover'
    | 'g-slam-windup' | 'g-slam-active' | 'g-slam-recover'
    | 'g-glide-windup' | 'g-glide-active' | 'g-glide-recover'
    | 'g-dive-windup' | 'g-dive-recover'
    | 'g-quad-windup' | 'g-quad-charge' | 'g-quad-breath-windup' | 'g-quad-breath-active' | 'g-quad-recover'
    | 'g-nova-windup' | 'g-nova-active' | 'g-nova-recover'
    | 'g-wing-windup' | 'g-wing-active' | 'g-wing-recover'
    // 三連射(stage-5の固有技・v0.25.2939)。判定は旧・翼撃と同一で、絵だけが3挺の銃になっている。
    | 'g-trishot-windup' | 'g-trishot-active' | 'g-trishot-recover'
    | 'g-sweepbeam-windup' | 'g-sweepbeam-active' | 'g-sweepbeam-recover'
    | 'g-talon-windup' | 'g-talon-recover'
    | 'g-boon-windup' | 'g-boon-recover'
    | 'g-reach-windup' | 'g-reach-recover' // v0.25.3159b: activeは廃止(複数本を同時に回すため)
    | 'g-nihil-chant1' | 'g-nihil-chant2' | 'g-nihil-chant3' | 'g-nihil-recover'
    // v0.25.3139(社長指示): グレン第二形態の通常技「尻尾の叩きつけ→弾の連射」。
    // 叩きつけの射程は**尻尾(連結パーツ)の長さそのもの**=パーツが減れば短くなる(見たまま=判定)。
    | 'g-tailslam-windup' | 'g-tailslam-active' | 'g-tailslam-volley' | 'g-tailslam-recover'
    // PACING_PUZZLE.md §9-4(削岩型の突き): 開始時にaiFromX/Y→aiTargetX/Yへ方向と帯(長さ200×半幅12)を
    // ロックし、activeで1回だけカプセル判定を積む(§6.28共通T3ゾーンと同型)。§9-8④: moveCancelGuardの
    // 観測対象外(watchはgauntletのみ+drillerは計測路に出ない)。
    | 'driller-thrust-windup' | 'driller-thrust-active' | 'driller-thrust-recover'
    // PACING_PUZZLE.md §14-2(降格死神=伐採人・logger。§9削岩型の写し+差分4点): 開始時に
    // aiFromX/Y→aiTargetX/Yへ帯の両端(長さ220×半幅26・プレイヤー方向と直交する横帯)をロックし、
    // activeで1回だけカプセル判定を積む(driller-thrustと同型)。§9-8④と同じくmoveCancelGuardの
    // 観測対象外(watchはgauntletのみ+loggerは計測路に出ない)。
    | 'logger-sweep-windup' | 'logger-sweep-active' | 'logger-sweep-recover'
    // ★社長指示2026-08-26「自転車、着地後1秒硬直」: 犬型(werewolf)の突進が終わった後の硬直。
    // 汎用'recover'はパンプキン型の描画(着地スカッシュ/盾落下)に結び付いているため別名にする。
    | 'dash-recover'
    // PACING_PUZZLE.md §16(雑魚の「詰めさせない技」・v4=平坦化版2026-09-16。§16-7b が名前の正本)。
    // bat: 走り寄る→(技の間合いで)回る→溜め→踏み込み→掴み→(留まる→離す→後ずさる)。
    | 'b-approach' | 'b-orbit' | 'b-windup' | 'b-lunge' | 'b-grab' | 'b-release'
    // skeleton: しゃがみ→弧で回り込む→噛み→(噛み後の硬直500ms)→(発火距離まで後退)。
    | 's-crouch' | 's-arc' | 's-bite' | 's-recover' | 's-retreat'
    // ゾンビ赤(200〜100px帯の2連撃): 帯で待つ→停止2000ms→(2倍速で射程75pxまで踏み込む)→1発目→よろけ→2発目。
    // ★z-lunge-in(検収監査A-2): §16-3に足した時に§16-7bへ反映し忘れていた相。技の頭(chaffMoveが
    // 立つ位置)はここ(biteAtより前)。
    // ★z-recover(§16-3z「歯応え」の仕上げ): 2発目解決後の硬直。その場で伸び切ったまま
    // 下がらない(=プレイヤーの取り分)。技の続きとして扱う(chaffMoveは立てたまま・s-recoverと同型)。
    // ★z-retreat(§16-A 7条目「技を出し切ったら得意な距離へ離れる」・社長指示2026-09-17):
    // 硬直(z-recover)明け→帯の真ん中(150px)まで後退。s-retreatと同じ型(硬直が先・後退が後)。
    // 紫の追尾(zrush)が終わった後もここへ入る(こちらは技の続きではないのでchaffMoveは使わない)。
    | 'z-wait' | 'z-red-pause' | 'z-lunge-in' | 'z-bite1' | 'z-stagger' | 'z-bite2' | 'z-recover' | 'z-retreat'
    // werewolf(自転車)★名前だけ先に足す(実装は別バッチ=§16-8b 10)。突進の硬直明けに向きを変えて
    // 発動距離まで走り去る相。§16の技ではない=chaffMove/枠は使わない(§16-7b)。
    | 'w-retreat'
    // リッチ「転移噛み」(§16-C・社長確定2026-09-18): その場で1秒硬直(赤い予告円)→予告が
    // 消え切った瞬間に目の前へワープして噛む。windup(0〜800ms)からbite(800〜1000ms)まで
    // 通しでこの1相(`biteAt`基準の経過msで内訳を出す=b-windup/b-lunge/b-grabのような細分けは
    // 持たない・§16-Cは1つの技=1本の予告)。`BITE_OK_PHASES`/`CHAFF_MOVE_PHASES`の両方に入れる。
    | 'lich-blink';
  aiPhaseUntil?: number; // 現フェーズの終了 gameTime
  aiReadyAt?: number;    // 次に特殊行動を開始できる gameTime(連発防止)
  aiTargetX?: number;    // 突進/着地の狙い座標(行動開始時のプレイヤー位置スナップ)
  aiTargetY?: number;
  aiFromX?: number;      // ジャンプ開始座標(着地までの補間元)
  aiFromY?: number;
  aiStartedAt?: number;  // ジャンプ開始 gameTime(アーク進行に使用)
  // 屋内ステージ用: 固定配置の休眠敵。dormant 中は静止し、aggroRange 内にプレイヤーが
  // 入ると起床(dormant=false)して以後通常追跡。fixed=距離カリングの対象外(常駐)。
  dormant?: boolean;
  /** 被弾で気付いている期限(gameTime・utils/labStealth.noticeOnHitPatch)。この間は見失わない。 */
  noticedUntil?: number;
  // BOT_AND_GHOST.md G2/§3裁定: ゴースト召喚成立の瞬間に health/maxHealth へ GHOST_BOSS_HP_MULT(1.6)を
  // 1回だけ適用したか(二重適用防止フラグ)。ゴーストが死んでも戻さない=trueのまま据え置く。
  ghostHpBoosted?: boolean;
  /** ★v0.25.3972: この個体へ守護霊を召喚済み(1個体1回。倒れても同じ個体へは再召喚しない=従来意図の明示化)。 */
  ghostSummonedOnce?: boolean;
  aggroRange?: number;
  fixed?: boolean;
  // PACING_PUZZLE.md §9-4/§9-7#6(削岩型): 近接武器の打撃を受けた瞬間 gameTime+2000 を書く。
  // 有効中はプレイヤー逆方向へspeed×1.5(通常移動より優先・突き3州には劣後=変位のみ重畳)。
  // 距離リサイクル/個体使い回しで必ずクリアする(directorTick.ts runOffscreenRecycleAndCull)。
  // §14-2④(伐採人・logger): この機構をそのまま共有する(フィールドは共用。§9-7#6の述語も
  // driller/logger両方へ適用=専用フィールドは新設しない)。
  drillerRetreatUntil?: number;
  // idol専用(§6.28-20・社長指示)の設置時の向き。true=水平ミラーして左向きで描画。既存の汎用
  // facingLeft機構は無い(ShadowCloneStateの同名フィールドとは別物=プレイヤー分身の描画専用)ため、
  // 「無ければidol専用に最小限を足す」方針でここへ足す。設置時に決定論的に算出して固定し、以後は
  // 更新しない(戦闘中に反転はしない=CLAUDE.md「Visual vs. hitbox」= 描画のみ・当たり判定は不変)。
  idolFacingLeft?: boolean;
  // ジャイアントバットの行動パターン別クールダウン(gameTime ms)。弾(fire profile)とは別系統。
  // (?giantscript=0の旧スクリプト専用。新スクリプトは下の gStomp/gSweep/gJump/gDash/gBoltReadyAt を使う)。
  gbJumpReadyAt?: number;
  gbDashReadyAt?: number;
  // ジャイアント新スクリプト(M51)専用: 技ごとの個別クールダウン(gameTime ms)。
  gStompReadyAt?: number;
  gSweepReadyAt?: number;
  gJumpReadyAt?: number;
  gDashReadyAt?: number;
  gBoltReadyAt?: number;
  // ジャイアント新スクリプト(M51)専用: 現在のフェーズ(HP60%以下=2)。フェーズ移行の瞬間だけ
  // giantPhaseFlashUntil までHPバーを点滅させる(合図の本体・社長裁定6.26-9 #4)。
  // M60(§6.28-11): storyBoss個体(isStoryBoss)だけHP30%以下でPhase3に到達しうる。通常城ボスは
  // isStoryBossがundefinedのままなので、gameStore.ts側の分岐によりこれまでどおり1|2までしか出ない。
  giantPhase?: 1 | 2 | 3;
  giantPhaseFlashUntil?: number;
  // M60(PACING_PUZZLE.md §6.28-11): この個体がstoryBossとしてスポーンされたか(グレン=stage-7 /
  // 未確認変異体=stage-ex1。spawnEnemyAt('giantbat',...)直後にuseGameLoop.tsがセットする)。
  // 通常ステージ(1〜6)の城ボスにはこのフィールド自体が付与されない(undefinedのまま)ので、
  // gameStore.ts側のジャイアント新スクリプトはisStoryBoss===trueの個体だけをPhase3対象にできる。
  isStoryBoss?: boolean;
  // isStoryBoss===trueの時だけ意味を持つ: Phase3の連携確率だけがグレンとEXで異なる(60%/70%)ため、
  // どちらの個体かをここで区別する(社長裁定6.28-11「EXはクリア後コンテンツなので60%→70%」)。
  storyBossVariant?: 'stage-7' | 'stage-ex1';
  // M65(社長指示): ジャイアント新スクリプトの踏み鳴らし/飛び掛かりの「実際に使うAoE半径」を、
  // 各技の溜め開始(windup)時にステージ別倍率(giantStageRangeMult)込みで確定してここへ持たせる。
  // シミュ側の命中判定(pumpkinBlasts)・描画側の赤円(pixiScene.ts)・レベルアップ保留判定
  // (isPlayerInAttackTelegraph)の3箇所が全てこのフィールドを読むことで、計算式を1つに保ち
  // 「赤い円より広い範囲で当たる」ドリフトを構造的に防ぐ(未設定時は無倍率の生半径にフォールバック)。
  // 障害物回避の進行状態(社長指示v0.25.2415)。判定は src/utils/enemyMotion.ts の純関数 stepAvoid が持つ。
  // 「進めない→横へ避ける→反対側→諦める」の3段階をこの1フィールドで持ち回る。
  // ボスがクリティカルで「痺れる」代わりに**動きが半減**する窓の終了時刻(gameTime基準・v0.25.2422)。
  // 通常敵の stunUntil(完全停止)とは別概念。ボス以外には設定されない。
  bossSlowUntil?: number;
  // ---- research/GHOST_BOSS.md v6(守護霊ボス「幻影」)。**全て gameTime 基準**(時計を混ぜない)。
  //      guardian-phantom 以外には一切書き込まれない(phantomGate が型で閉じる)。
  /** 直近に**有効な**ダメージが入った時刻。ここから INVULN_MS の間は被弾無敵(プレイヤーと同条件)。 */
  gpHitAt?: number;
  /** 無敵で無効化した打撃の時刻(描画=小さな白点滅の起点。ヒットSEは鳴らさない)。 */
  gpBlockedAt?: number;
  /**
   * research/SAME_ARENA.md O-1: 幻影が「誰のビルドで戦うか」。スポーン時(useGameLoop の1箇所)に
   * 積む。**守護霊の `Summon.ghostBuild` と同じ型**なので、`resolveGhostBuild` /
   * `ghostActorPlayer` がそのまま流用できる(式を複製しない)。
   * 未設定=従来どおり(ビルド無し=初期装備の決闘)。
   */
  phantomBuild?: PlayerBuildSnapshot;
  /**
   * research/BRAWLER_PHANTOM.md: 固有の幻影(ユニーク人格)の印。汎用の幻影(中身が毎回ちがう人)には付かない。
   * 報酬・遭遇の記録・格闘の頭脳はこの印で分ける(型は同じ guardian-phantom)。
   */
  phantomUnique?: PhantomUniqueKind;
  /** ★孫悟空のレベル(research/BRAWLER.md §36-1・1〜4と済=5)。出した時に決める(練習=対策室は1)。無し=1。 */
  kenkiLv?: 1 | 2 | 3 | 4 | 5;
  /**
   * 徘徊の枠で遠くに出した固有の幻影(拳鬼)が、まだ画面に入っていない(名前の帯・アテンションを出す前)。
   * この間はボス戦のカメラ(引き・ボスの方への寄せ)を掛けない(社長実機2026-11-11「拳鬼が出たタイミングかな?変なカメラワークになった」)。
   * 姿が画面に入った時に外す。
   */
  phantomUnmet?: boolean;
  /** 本編の徘徊の孫悟空が名乗った時刻(gameTime)。ここから2分で跳んで帰る(utils/kenkiLeave)。強制出現・対策室は持たない=帰らない。 */
  kenkiMetAt?: number;
  /** 孫悟空が跳んで帰り始めた時刻(gameTime)。この間は頭脳を止め、何も当たらない(isUntouchable)。終わったら enemies から外す。 */
  kenkiLeaveAt?: number;
  /** research/BRAWLER_PHANTOM.md: 格闘の幻影の格闘の状態(プレイヤーの player.brawler と同じ型・同じ純関数で進める)。 */
  phantomBrawler?: BrawlerState;
  /** 格闘の幻影の構えの終わり(gameTime)。この間は窓パリィの窓が開いている(phantomGate の窓モデルのまま)。 */
  gpGuardUntil?: number;
  /** research/BRAWLER_PHANTOM.md §14: 拳鬼の縮地(at=Date.now・from=元の中心)。描画が元の所の残像と現れるフェードに使う。 */
  gpShukuchi?: { at: number; fromX: number; fromY: number };
  /**
   * research/BRAWLER_PHANTOM.md §16-5: 拳鬼の技の予備動作の最中(描画が読む=どのコマ・向き)。正の状態は制御の側(PhantomBrawlerRuntime.prep)。
   * 未設定=予備動作をしていない。
   */
  gpBrawlerPrep?: { tex: KenkiPrepTex; dirX: number };
  /** research/BRAWLER_PHANTOM.md §16-8: 拳鬼が近接(打撃・技)で食らった最後の時刻(gameTime・gameStore.gatePhantomHit が打つ)。制御が技ポイント+1に使う。 */
  gpMeleeHurtAt?: number;
  /**
   * research/BRAWLER_PHANTOM.md §16-10(レバーガード): 拳鬼の「レバー」=その tick に頭脳が決めた歩く向き(長さ1)。
   * 制御(phantomTick)が毎 tick 書く。動作の最中(段・技・予備動作・ステップ・跳びかかり・秘奥義・押されている最中)・固まり・歩いていない時は未設定
   * =レバーガードは張れない。被弾の関所(gameStore.gatePhantomHit)が読む。
   */
  gpLeverX?: number;
  gpLeverY?: number;
  /** §16-10: 拳鬼がレバーガードで受けた最後の時刻(gameTime・関所が打つ)と、その攻撃の進む向き(長さ1=押される向き)。制御が小さい押し・絵・音に使う。 */
  gpLeverGuardAt?: number;
  gpLeverGuardDirX?: number;
  gpLeverGuardDirY?: number;
  /** 格闘の幻影が撃った気功(1発まで・描画も読む)。x/y=今の位置、traveled=飛んだ距離。 */
  /** melee=台本(2・3)の締めの気功(近接の打撃と同じ扱いで当てる=プレイヤーの被弾無敵に吸われない・§16-8)。 */
  gpKiko?: { id: string; x: number; y: number; dirX: number; dirY: number; traveled: number; createdAt: number; melee?: boolean;
    /** 構えの反撃の気功(代金なし・威力×BRAWLER_GUARD_COUNTER_KIKO_MULT・utils/kenkiGuardKb.kenkiGuardCounterKikoDue)。 */
    counter?: boolean };
  /** 2発目の気功(カウンターマスターの気功の二連発で1発目がまだ飛んでいる時・型と扱いは gpKiko と同じ・描画も読む)。 */
  gpKiko2?: Enemy['gpKiko'];
  /**
   * research/SAME_ARENA.md O-1: 幻影**自前**のサブウェポンCD帳簿(gameTime基準)。
   * 守護霊の `Summon.ghostSubWeaponCooldowns` と同型=**3者が別財布**(社長裁定2026-08-23)。
   */
  phantomSubWeaponCooldowns?: Partial<Record<SubWeaponKey, number>>;
  /**
   * ★research/SAME_ARENA.md O-3: 「次のサブ発動1回」を幻影がオーナーとして使う予約。
   * 守護霊の `Summon.ghostSubClaim` と同型で、判断も**同じ純関数**(`shouldGhostClaimSub` に
   * 記録の `subUsesPerMin` を渡す)。実際の発動はサブ入口が次フレーム以降にCD明けで解決する。
   */
  gpSubClaim?: boolean;
  /** 幻影が最後にサブを実際に使った時刻(ms・Date.now基準)。予約間隔の起点。 */
  gpLastSubUseAt?: number;
  /** パリィ成立の時刻。**次tickの phantomTick が消費**して即反撃を1回割り込ませる(ハンドシェイク)。 */
  gpParriedAt?: number;
  /** 幻影が銃弾をパリィした打刻(gameTime)。同tickの弾ヒット処理が消費して弾を打ち返す(v0.25.3665)。 */
  gpBulletParriedAt?: number;
  /** パリィの再発火が許される時刻。 */
  gpParryCdUntil?: number;
  /** 対人トラップの効果が切れる時刻(Date.now)。プレイヤーの罠を踏んだ幻影に4つの効果(移動7割/貰うクリ+10%/リロード1.5倍/CD短縮無効)=プレイヤーと同じ(社長指示2026-10-10「幻影も効果を揃える」)。 */
  gpTrapDebuffUntil?: number;
  /** 即発近接を振った時刻(描画=斬撃弧+踏み込みの起点)。 */
  gpSwingAt?: number;
  /**
   * ★幻影の近接の前隙(社長裁定2026-08-24・SAME_ARENA.md §7)。振り始めた時刻(**gameTime**)。
   * `MELEE_WINDUP_MS` 経過後に `runPhantomTick` が判定を解決する。undefined=前隙中の振りは無い。
   * **プレイヤーにカウンターされたら消す**(=振りが中断される。プレイヤー側の `pendingSwingAt` と同型)。
   */
  gpPendingSwingAt?: number;
  /** その振りの向き(rad)。判定に使ったカプセルと同じ角度を描画へ渡す。 */
  gpSwingAngle?: number;
  /** research/LUNGE_DODGE.md §4: 抜けの振りの滑る向き(rad)。普段の振りは undefined(=gpSwingAngle の向きへ滑る)。描画の踏み込みもこの向き。 */
  gpLungeAngle?: number;
  /** 銃を撃った時刻(描画=マズルフラッシュ+反動の起点)。 */
  gpShotAt?: number;
  /** その射撃の向き(rad)。 */
  gpShotAngle?: number;
  // UNIQUE_WEAPONS.md §17-6b P2: 幻影の火炎放射器(すべて gameTime)。gpFlamerWindupAt が在る間=溜め〜噴射の一続き
  // (溜め開始の時刻。最初の炎=+PHANTOM_FLAMER_WINDUP_MS)。向き(gpFlamerAngle)は一続きの間固定。
  // gpFlamerPulses=この一続きで出した炎の数。LastPulseAt/SprayStartAt は炎の絵の立ち上がり・減衰用に一続きの後も残す。
  gpFlamerWindupAt?: number;
  gpFlamerAngle?: number;
  gpFlamerPulses?: number;
  gpFlamerLastPulseAt?: number;
  gpFlamerSprayStartAt?: number;
  // ---- O-3b-2 召喚系(分身・援護射撃)・research/SAME_ARENA.md §3-d-4(社長裁定「そのままの仕様で」) ----
  /** 幻影が出した分身(プレイヤーの store.shadowClone / 守護霊の Summon.ghostShadowClone と同型・同ルール)。
   * 狙いだけプレイヤーへ向ける(器・寿命・攻撃間隔・最大1体は共通)。 */
  gpShadowClone?: ShadowCloneState;
  /** 「移動中のみ進む」サブ(援護射撃)の主語判定用。プレイヤーの isMoving と同じしきい値
   * (`ghostIsMovingNow`)で `runPhantomTick` が毎tick書く。 */
  gpIsMoving?: boolean;
  /** 援護射撃の専用タイマー(store.supportSniperCdMs / Summon.ghostSupportSniperCdMs と同型・移動中のみ進む)。 */
  gpSupportSniperCdMs?: number;
  /** カウンターマスター覚醒(Lv3)の+30%の締め切り(gameTime)。幻影自身のカウンター成立で付く(プレイヤーの player.counterMasterBuffUntil と同じ意味・utils/actorCounterMaster)。 */
  actorCounterMasterBuffUntil?: number;
  // 連続ジャンプ(グレン専用・v0.25.2430)。3つの着地点を**溜め開始でまとめてロック**して持ち回る。
  // 平たい配列 [x1,y1,x2,y2,x3,y3](中心座標)。判定側と描画側が同じ配列を読む=図形と判定が必ず一致する。
  gTriJumpPts?: number[];
  gTriJumpIdx?: number; // いま何発目へ飛んでいるか(0始まり)
  // 咆哮弾のパターン(社長裁定v0.25.2423「AとBを2パターンとして入れよう」)。溜め開始で抽選して固定する。
  //  'fan'   = 扇状に同時発射(Phase2で本数増)。真っ直ぐ逃げても外側の弾に当たる=横取りの位置取りを強制。
  //  'burst' = 同じ方向へ短間隔の3連射。横移動なら全部避けられる=「止まると死ぬ」圧に特化。
  gBoltPattern?: 'fan' | 'burst';
  gBoltShot?: number; // burstの何発目まで撃ったか(1始まり)
  avoid?: import('../utils/enemyMotion').AvoidState;
  gStompRadius?: number;
  gJumpRadius?: number;
  // §15追尾相パイロット(sweep限定): 照準の永続状態(位置+速度=stepLaserAimの物理・gReachShotsのax/avxと同系)。
  // 経由した印としてロック白フラッシュの表示条件にも使う(pixiScene・trackを通らないwindupでは光らせない)。
  gTrackAimX?: number;
  gTrackAimY?: number;
  gTrackVx?: number;
  gTrackVy?: number;
  // M66(PACING_PUZZLE.md §6.26-11・stage-1/3/4/5限定)。
  // 三連突進(quaddash)の何回目か(0始まり・固定3回で終了=giantQuadDashComplete)。
  gQuadIndex?: number;
  // v0.25.3126(社長指示「触手は1秒置きにターゲティングしなおして発動3連発」): 触手の何発目か(0始まり)。
  // 三連突進(gQuadIndex)と同じ作法=1つの技の中で反復する回数を敵が持ち回る。
  gReachIndex?: number;
  /**
   * v0.25.3159b(社長指示「触手2.3秒のところで次の触手発動(つまり少し被る)」):
   * **同時に存在する触手**の配列。溜め(2.6秒)より短い間隔(2.3秒)で次を出すため、
   * 1本ずつの状態機械では表現できなくなった=技の間だけボスが複数本を持ち回る。
   * t0=この触手が生えた gameTime / a*=追尾照準の位置と速度 / idx=何本目 / fired=判定を出し終えたか。
   * ※`aiFromX/aiTargetX` は**最新の1本**を写す(既存の描画・ゴースト・記録がそこを読むため)。
   */
  // fx/fy/tx/ty(検収是正・中2): 判定を積んだ瞬間の帯の始点/終点(fired=true時のみ設定)。
  // research/AI_HUMANIZE.md B1のsettleEpisodeが、このサイクルで実際に張った全本をbandsへ列挙するために使う
  // (旧実装は最後の1本だけ写していた=多帯州の記録漏れ)。
  gReachShots?: { t0: number; ax: number; ay: number; avx: number; avy: number; idx: number; fired?: boolean; fx?: number; fy?: number; tx?: number; ty?: number }[];
  // v0.25.3145(社長指示「触手、ミーミルレーザーと同じく切り返しで避ける3連技に変更」):
  // 溜め中に**慣性を持って追いかけてくる照準**の位置と速度。ミーミルのレーザーと同じ
  // `stepLaserAim`(mimirLaserTrack.ts)で更新する=避け方の文法を1本に保つ。
  // ※これは「狙い点」で、赤い帯の終点(aiTargetX/Y)はここから毎tick導出する(絵と判定は同じ座標)。
  gReachAimX?: number;
  gReachAimY?: number;
  gReachAimVX?: number;
  gReachAimVY?: number;
  // v0.25.3139: 尻尾叩きつけ後の弾連射で「あと何回撃つか」。0で連射終了→硬直へ。
  gTailVolleyLeft?: number;
  gTailVolleyAt?: number; // 次の斉射の gameTime
  // v0.25.3075: 滑空(glide)の**実際の飛び出し位置**(実行に入った瞬間の座標)。
  // aiFromX/Y は溜め開始でロックした「予告の線の始点」で、溜め中の後退りぶんズレる。
  // 移動をaiFromから始めると飛び出しの瞬間に前へワープする(=カクつきの主因)ため、
  // 見た目の移動だけこの実位置から始める(予告の線・当たり判定のカプセルはaiFromのまま=不変)。
  gGlideFromX?: number;
  gGlideFromY?: number;
  // ステージ固有技(独自技/大技)ごとの個別クールダウン(gStomp/gSweepReadyAt等と同じ作法。
  // 1フィールドへ集約=8個別フィールドを増やさない)。
  gStageReadyAt?: Partial<Record<'bite' | 'slam' | 'glide' | 'dive' | 'quaddash' | 'nova' | 'wing' | 'sweepbeam' | 'trishot', number>>;  // trishot: v0.25.3046(v2939の改名時にキー追加漏れ=三連射が一度も抽選されなかった真因)
  // M67(PACING_PUZZLE.md §6.26-12・stage-7のグレン限定)専用: 血の爪痕/血の弧/伸びる触手/虚無の三唱の
  // 個別クールダウン(gStageReadyAtと同じ作法で別フィールドに分離=通常城ボスのgStageReadyAtには
  // 一切書き込まない=互いに独立)。
  gGlenReadyAt?: Partial<Record<'talon' | 'boon' | 'reach' | 'nihil' | 'trijump' | 'tailslam', number>>;
  // v0.25.3029(社長裁定「二体」): stage-7ラスボスの形態。1=第一形態(倒すと討伐アテンションの後に
  // 形態2が湧く・ミッション進行は確定しない)/2=第二形態(変身後の姿+連結パーツ+胴体弾。
  // 倒すと従来どおりクリア)。stage-7のstoryBossスポーン経路でのみ立つ(EX/イベント産は undefined)。
  glenForm?: 1 | 2;
  // v0.25.3027(社長裁定): グレン第二形態の胴体弾(連結パーツから±45°のV字斉射)の最終発射時刻
  // (gameTime基準)。スポーン時に種付けして初回はCD後(監査指摘=出現演出と16発の同時発火防止)。
  glenVolleyAt?: number;
  // 遅延起爆の待ち行列(固定遅延=学習装置①。乱数にしない)。滑空の二撃目(1件)/三連突進が残す氷
  // (3件)/翼撃の三拍目(1件)で共用する汎用キュー。ice=trueなら着弾FXが青版(既存pumpkinBlastsの
  // ice:trueをそのまま流用)。capsuleがあれば帯(翼撃三拍目)、無ければ円(それ以外)として起爆する。
  // M67追加: burst=一度この一撃(pumpkinBlasts)を消化済みか(floorUntil付きエントリを即削除せず
  // 保持するための多重発火防止フラグ)。floorUntil=このgameTimeまでは爆発後も「床」として保持し
  // 続ける(血の弧=boon専用。未設定なら従来どおりfireAt直後に削除=既存3用途は無改変)。
  // G4a追加: moveKey=この遅延起爆がどの技のものか(BOT_AND_GHOST.md §2.9 技への反応表の計測タグ。
  // **記録専用**=起爆処理はこの値を判定に使わず、pumpkinBlasts経由でdamagePlayerのdamageSourceMoveへ
  // 渡すだけ。未設定=従来どおり)。
  giantDelayedHits?: { x: number; y: number; radius: number; bornAt: number; fireAt: number; ice?: boolean;
    capsule?: { fx: number; fy: number; tx: number; ty: number; halfWidth: number };
    burst?: boolean; floorUntil?: number; moveKey?: string;
    // research/SHIELD_BLOCK.md §1-1: pumpkinBlasts へ書き写す時にそのまま渡す(帯の起点 / レーザー扱い)。
    origin?: { x: number; y: number }; beam?: true;
    // v0.25.3126(社長指示「三唱のダメージを100に」): この遅延起爆だけダメージを上書きする。
    // 未設定=従来どおり enemy.damage(=技ごとに変えていなかった旧仕様)。
    damage?: number;
    // v0.25.3079: 爆発の一瞬前の「ピカッ」を1回だけ出すための印(社長指示)。
    flashed?: boolean }[];
  // 継続判定技(氷結波の輪/三連突進の吐息/掃射)が「このactiveフェーズで既に1回命中させたか」。
  // 回転/拡大する図形は毎フレーム自己検出するため、多重ヒットを防ぐ1回きりフラグ(windup開始でfalseへ)。
  giantActiveHit?: boolean;
  // ★ウリの炎の床(炎輪 uri-firering / HP50%以下の大薙ぎ・utils/uriFireRing.ts が正本)。
  // 置かれた炎そのものは store の `uriFlames`(本体の tick と独立=倒れても・固まっても予定どおり燃えて消える)。
  // ここはこれから置く炎(技の始まり uriFlamePlanAt からの経過 dt で1つずつ置く)。技が途切れたら捨てる。
  uriFlamePlan?: { x: number; y: number; dt: number; src: UriFlameSrc; closer?: true }[];
  uriFlamePlanAt?: number;
  // 炎輪のクールダウン明け(gameTime)・周回の始点の角度と向き(+1/-1)。
  uriFireRingReadyAt?: number;
  uriFireRingTheta0?: number;
  uriFireRingDir?: 1 | -1;
  // ハンター変異体: 撤退中フラグ。true の間は updateEnemies の通常追跡から除外し、専用イベント
  // コントローラ(useGameLoop)がプレイヤーから離れる方向へ移動させ、画面外で消滅させる。
  hunterFleeing?: boolean;
  // ハンター変異体: 検知済み(プレイヤーを視界に捉えた=被監視 or 追跡中)。true の間だけ方角矢印を出す。
  hunterAlerted?: boolean;
  // 訓練(M0)の台本の敵(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」): 倒しても報酬(経験値・落とし物)も
  // 撃破の演出(崩壊・帯・年表)も出さない。#9 のハンターに付ける(撃破の枝でも報酬を出さない)。
  m0NoReward?: boolean;
  // 訓練(M0)#9 の台本の跳び(グレッグへ/フレアへ)。溜めを始めた時刻(gameTime)と狙いの中心。
  // 予告の円(pixiScene)は溜めの頭から出し、着地の瞬間に消え切る(赤い予告の掟②③)。自律の跳びには付かない。
  m0JumpStartAt?: number;
  m0JumpAimX?: number;
  m0JumpAimY?: number;
  // ハンター変異体: 索敵中(dormant)の徘徊ウェイポイント状態(src/utils/hunterWander.ts参照)。
  hunterWanderTargetX?: number;
  hunterWanderTargetY?: number;
  hunterWanderNextAt?: number;
  // ハンター変異体: 索敵タイムアウトで立ち去る際のフェードアウト開始 gameTime。設定中は静止し、
  // HUNTER_LEAVE_FADE_MS 経過で消滅する(useGameLoop.ts)。描画側(pixiScene.ts)はこれを基にαを下げる。
  hunterLeavingAt?: number;
  /** research/HUNTER_PATROL.md: 巡回中のハンターの輪の半径(原点中心)。設定中は store の徘徊で動かさない(巡回の制御が動かす)。 */
  hunterPatrolR?: number;
  /** ワープ(薄れて消える/現れる)の開始時刻(gameTime)。描画の濃さだけに使う。 */
  hunterWarpOutAt?: number;
  hunterWarpInAt?: number;
  /** 巡回中のハンターが今は見つけない(大きなイベント・演出・通信の最中)。視界の円も出さない。 */
  hunterWatchOff?: boolean;
  // パニッシャーで「巻き込まれて」ノックバックした敵の印。これ以上は連鎖させない(1次まで)。
  punisherHopped?: boolean;
  // 抱卵型(旧ghost): 次に緑卵を撒く gameTime(ms)。バースト中は0.5秒間隔、完了後は3秒CD。
  eggLayAt?: number;
  // ★**直前に卵を産んだ時刻**(gameTime・`eggLayAt` と同じ時計)。産卵の震え(`utils/eggTremble.ts`)が
  // 「出た後の余韻」を描くためだけに使う**描画専用の打刻**。判定・卵の出方・数・間隔には一切関与しない。
  eggLaidAt?: number;
  // 抱卵型: 現在のバーストで撒いた個数(0..EGGCARRIER_BURST_COUNT)。3個で0へ戻し3秒CD。
  eggBurstCount?: number;
  // 叫喚型(screamer): 次に叫喚(溜め開始)する gameTime(ms)。初回=出現3秒後、以降10秒間隔。
  screamNextAt?: number;
  // 叫喚型(screamer): 置き去りから進む先の辺の外へ動かした gameTime(ms)。続けて動かさないための印(screamerGate.screamerWarpDue)。
  screamerWarpAt?: number;
  // ボス共通の体勢値。未設定時はボス種別ごとの最大値として扱う。
  bossPosture?: number;
  /** ★対人の体勢(SAME_ARENA.md §9)。幻影専用(プレイヤー側は Player.pvpPosture)。 */
  pvpPosture?: PvpPostureState;
  bossPostureRecoveryCap?: number;
  bossPostureLastDamageAt?: number;
  /** ★体勢の削りの待ち(0.3秒・POSTURE_CHIP_CD_MS)の起点。攻撃の削り(family='attack')だけが打つ(research/dps-sim/POSTURE_SPEC.md §6 A1)。 */
  bossPostureChipCdAt?: number;
  /** ★待ちの間にすでに入った攻撃の削りの最大(%)。待ちの中で、これより大きい削りは差分だけ入れて、この値を上げる(POSTURE_SPEC §6・監査2巡目の指摘5)。 */
  bossPostureChipCdMaxPct?: number;
  bossPostureLockUntil?: number;
  bossBreakRewardRemaining?: number;
  // 体勢崩し(紫)の終了 gameTime(ms)。
  bossFullStunUntil?: number;
  // PACING_PUZZLE.md「★ボスの「止める効果」の作り直し」①逓減(DR)。ノックバック/黄色クリの窓/
  // 罠の拘束/気絶を1カテゴリとして数える共有状態(src/utils/bossStopDr.ts・Date.now()基準)。
  // 紫(体勢崩し・bossFullStunUntil)は対象外=この3フィールドとは無関係。
  bossStopDrStage?: number;       // 0/未設定=1回目待ち・1=2回目待ち・2=3回目以降(耐性)
  bossStopDrLastAt?: number;      // 直近のDR判定(成功/ブロックとも)のDate.now()
  bossStopDrImmuneUntil?: number; // 3回目で立つ完全耐性の終了時刻(Date.now()基準)
  // 屋内ステージの固定敵が「画面外に出たら戻る」最初の定位置(スポーン座標)。
  homeX?: number;
  homeY?: number;
  // ステージ2(研究所)専用: 起床中のlab-zombieが「見えていない」(LOS遮断 or 距離>
  // LAB_LOSE_SIGHT_RANGE)状態になり始めた gameTime(ms)。見えている間は undefined(タイマーなし)。
  // 1000ms 継続で dormant=true に戻る(src/utils/labStealth.ts の evaluateLabLoseSight が判定)。
  losLostSince?: number;
  // 裏ボス(mimir/jormungand)専用の状態機械(useGameLoop の専用コントローラが駆動)。
  // 通常の updateEnemies の追跡AIからは除外され、ここで動き/攻撃/帰巣を管理する。
  // トール(ステージ5)専用の追加ステート(社長指示・独自攻撃。弾もダッシュも使わない):
  //  issen-windup/issen-dash = 一閃(3秒溜め→赤ライン上のみ判定の高速移動) /
  //  tsuki-windup/tsuki = 突き(1秒停止→ダッシュ射程・幅の刺突) /
  //  harai-windup/harai = 払い(旋回中のみ・逆回転1秒+並行な赤ライン→横払い) /
  //  jump-windup/jump-attack/jump-recover = ジャンプ攻撃(遠距離から連続被弾で間合いを詰める) /
  //  counter-leap = カウンター成立時、近接距離ギリギリ外へ高速後退。
  //  backstep = 旋回距離より近づかれた時、たまに発火する短時間の後方ステップ(社長指示)。
  //  orbit-step = 旋回中(適正距離)にたまに混ぜる、接線方向への短時間ステップ(社長指示)。
  // ミゲル(ゲート2ボス)専用の追加ステート(2発コンボ=横払い→縦払い。各々が独立した溜め+実行):
  //  tate-windup = 縦払いの溜め(横払いharai-windupと同仕様=静止・赤ライン予告・カウンター可)。
  //  tate = 縦払いの実行(プレイヤー位置に画面縦のラインをロック。当たり判定はharaiと共通=向きのみ縦)。
  // PACING_PUZZLE.md §6.28(バッチM53/M55/M57/M61/M62/M63・ロットL2): ゲート2ボス6体のソウル式化で
  // 追加した状態(4チャンネル分解=windup/active/recoverの共通語彙。同名でも解釈はボス種別ごとに
  // runXTickが行うため、複数のボスで同じ名前を再利用してよい=union膨張を避ける既存の作法どおり)。
  //  volley-windup/volley-recover = 弾3連の溜め/硬直(ミゲル/ジブリル共通)。
  //  tate-recover = ミゲル縦払いの硬直【新設】。mdash-windup/mdash-move/mdash-recover = ミゲル踏み込み【新規】。
  //  lantern-windup/lantern-recover = ジブリル ランタン火の溜め/硬直。
  //  consecrate/consecrate-windup/consecrate-recover = ジブリル 聖別【新規・Phase2】。warp-windup = ジブリル転移の溜め【新設】。
  //  bone-windup/bone-recover = ラフィ骨刃の溜め/硬直【新設】。
  //  sweep/sweep-windup/sweep-recover = 近接の薙ぎ払い(ラフィ【新規・Phase2】/ウリ大薙ぎ/スリィエル本体薙ぎ 共通)。
  //  downslash/downslash-windup/downslash-recover = ウリ振り下ろし(縦・内径なし)。
  //  thrust/thrust-windup/thrust-recover = ウリ踏み込み突き(遠帯)。
  //  bolt-windup/bolt-recover = ウリ炎の光輪(小技・弾3発)。
  //  ring-move-windup(環の移動)/ring-beam-windup(T6線)/ring-active(発射)/ring-recover = スリィエル環の射出。
  //  ring-spin-windup/ring-spin/ring-spin-recover = スリィエル環の回転斬。
  //  gaze-windup/gaze-recover = 単眼の小技(スリィエル単眼の凝視/アクラシエル単眼レーザー 共通)。
  //  spike-windup/spike/spike-recover = アクラシエル放射棘。spear-windup/spear-recover = 結晶の槍(設置)。
  //  warp-out/warp-in/warp-recover = アクラシエル転移。burst-windup/burst/burst-recover = 収縮→爆発。
  // PACING_PUZZLE.md §6.28-5/7/9/10(バッチM54/M56/M58/M59・ロットL3): 裏ボス4体(mimir/jormungand/
  // skadi/thor)へ追加した硬直(recover)+新技の状態(同名でも解釈はボス種別ごとに分岐する既存の作法)。
  //  burst-recover/radial-recover/dash-recover/laser-recover = 弾3連/全方位/突進/レーザーの硬直
  //  (mimir/jormungand/skadi/mimirのlaser共通。既存の'burst'/'radial'/'dash'/'laser-fire'アクティブの後に挿入。
  //  burst-recoverはアクラシエルの収縮→爆発でも使われる名前だが、解釈はboss.type側で分岐するため衝突しない)。
  //  skadi-ice-recover/skadi-blade-recover = スカジ 氷塊/氷刃の硬直。
  //  bite-windup/bite/bite-recover = ミーミル「群体の噛みつき」(§6.28-15裁定で「踏み潰し」から改名。密着帯)。
  //  coil-windup/coil/coil-recover = ヨルムンガルド「うねり」(近帯・Phase2限定)。
  //  cage-windup/cage/cage-recover = スカジ「氷結の檻」(全帯・Phase3限定)。
  //  issen-recover/tsuki-recover/harai-recover = トール 一閃/突き/払いの硬直【新設】(jump-recoverは既存のまま)。
  // research/THOR_ISSEN_REWORK.md(社長指示2026-08-20/21): トールの一閃を2段化+新技「突進」。
  //  issen-nihil = 一閃の段1「無の境地」。**紫の円**(半径 issen.nihilRadius)を出すだけでダメージなし・
  //   カウンター不可。300ms後に必ず issen-windup(段2=赤)へ進む。この円の中で**プレイヤーが近接を振ると
  //   即 issen-dash**(=必中一閃。Enemy.issenGuaranteedUntil が立ちカウンター経路を閉じる)。
  //   ★接尾辞 '-windup' を**付けない**のは、付けると isBossCounterableNowApprox(語尾判定)と
  //   botSkill の帯脅威(bs.endsWith('-windup'))が「カウンターできる赤帯」と誤答するため。
  //  thor-dash-windup/thor-dash-move/thor-dash-recover = トール「突進」(ミゲル型)。
  //   ★裏ボス3体の 'dash-windup'/'dash'/'dash-recover' とは**別名**にしてある(同じ状態機械=
  //   useGameLoop の同じ if/else 連鎖を通るため、同名にすると裏ボスの突進ハンドラが動いてしまう)。
  // PACING_PUZZLE.md §6.28-20(バッチM64): idol(stage-2隠しボス)専用の状態(他ボスと名前が衝突しないよう
  // idol-接頭辞を付ける。近づくほど安全=全ボスの逆で、他ボスの語彙を流用しない独立の状態機械)。
  //  idol-aim-windup/idol-aim/idol-aim-recover = 狙い撃ち(遠)。
  //  idol-fan-windup/idol-fan/idol-fan-recover = 連射(中・Phase2で扇3→5本)。
  //  idol-roll-windup/idol-roll/idol-roll-recover = 離脱ローリング(近・無敵なし)。
  //  idol-punch-windup/idol-punch/idol-punch-recover = 至近の殴り(近)。
  bossState?: 'chase' | 'aim-burst' | 'burst' | 'aim-radial' | 'radial' | 'skadi-ice' | 'skadi-blade' | 'dash-windup' | 'dash' | 'return' | 'laser-windup' | 'laser-fire' | 'laser-broken'
    | 'issen-windup' | 'issen-dash' | 'tsuki-windup' | 'tsuki' | 'harai-windup' | 'harai' | 'tate-windup' | 'tate' | 'jump-windup' | 'jump-attack' | 'jump-recover' | 'counter-leap' | 'backstep' | 'orbit-step' | 'volley' | 'lantern' | 'bone'
    | 'volley-windup' | 'volley-recover' | 'tate-recover' | 'mdash-windup' | 'mdash-move' | 'mdash-recover'
    | 'lantern-windup' | 'lantern-recover' | 'consecrate' | 'consecrate-windup' | 'consecrate-recover' | 'warp-windup'
    | 'bone-windup' | 'bone-recover'
    // ★ラフィの挟み斬り(rf-flank): 踏み切りの溜め/宙(当たり判定なし)/3回目の前の間。切り裂きそのものは薙ぎの州(sweep-*)を使う。
    | 'flank-takeoff' | 'flank-hop' | 'flank-pause'
    // research/BRAWLER_PHANTOM.md: 格闘の幻影(拳鬼)の行動中=技の最中(固まらない)/戻り=硬直(-recover の綴りで固まる)。
    | 'gp-brawler' | 'gp-brawler-recover'
    | 'lance-windup' | 'lance' | 'lance-recover'
    | 'trinity-windup' | 'trinity-recover' // ジブリルの三位の槍(分身して3本同時のランス)
    | 'sweep' | 'sweep-windup' | 'sweep-recover' | 'downslash' | 'downslash-windup' | 'downslash-recover'
    | 'thrust' | 'thrust-windup' | 'thrust-recover' | 'bolt' | 'bolt-windup' | 'bolt-recover'
    // ウリの炎輪(2026-11-30): 後退→周回→硬直(utils/uriFireRing.ts)。
    | 'firering-retreat' | 'firering-orbit' | 'firering-recover'
    | 'ring-move-windup' | 'ring-beam-windup' | 'ring-active' | 'ring-recover'
    | 'ring-spin-windup' | 'ring-spin' | 'ring-spin-recover' | 'gaze-windup' | 'gaze-recover'
    // スリィエル: 環の射出 Phase2 の2本目だけが残っている間(1本目は撃ち終わり・社長指示2026-11-30「2本目を0.5秒ずらして」)
    | 'ring2-tail'
    // スリィエル: 四重の金環(社長指示2026-11-30)。windup=各周の溜め / spin=1周 / recover=技の後の休み
    | 'quadring-windup' | 'quadring-spin' | 'quadring-recover'
    | 'spike-windup' | 'spike' | 'spike-recover' | 'spear-windup' | 'spear-active' | 'spear-recover'
    | 'warp-out' | 'warp-in' | 'warp-active' | 'warp-recover' | 'burst-windup' | 'burst' | 'burst-recover' | 'gaze-active'
    | 'radial-recover' | 'dash-recover' | 'laser-recover'
    | 'skadi-ice-windup' | 'skadi-blade-windup' | 'skadi-ice-recover' | 'skadi-blade-recover'
    | 'bite-windup' | 'bite' | 'bite-recover'
    | 'coil-windup' | 'coil' | 'coil-recover'
    // research/JORM_DANMAKU.md(社長指示2026-10-02): ヨルムンガルドの弾幕技。導入の叩きつけ(2連/3連)→弾幕。
    //  jslam-windup = 1段目の溜め(全段の赤い円が同時に出る) / jslam-hit = 各段の叩く瞬間 / jslam-rewind = 次の段への振り上げ。
    //  jwave-open/jwave/jwave-recover = 弾幕A「波と粒の境界」。jrain-open/jrain/jrain-recover = 弾幕B「降り注ぐ星弓」。
    //  ★弾幕の溜めは語尾 '-windup' を**付けない**(語尾ルールが「カウンターできる赤い帯」と誤読するため=issen-nihil と同じ理由)。
    | 'jslam-windup' | 'jslam-hit' | 'jslam-rewind' | 'jslam-recover'
    | 'jwave-open' | 'jwave' | 'jwave-recover' | 'jrain-open' | 'jrain' | 'jrain-recover'
    | 'jfreeze-open' | 'jfreeze' | 'jfreeze-recover' // 弾幕C「凍てつく牙」(§10・HP60%以下で解禁)
    // ★台本「潜行」(utils/jormBurrow.ts・HP50%未満): 潜る→地中→裏に出る。判定なし・無敵。出現の後は jslam-windup(3連)へ。
    | 'jburrow-sink' | 'jburrow-under' | 'jburrow-rise'
    | 'wheel-windup' | 'wheel-fire' | 'wheel-recover' // ミーミルの紫の車輪(research/MIMIR_WHEEL.md)
    | 'lattice-windup' | 'lattice-recover' // スカジの氷の格子(research/SKADI_LATTICE.md)
    | 'cage-windup' | 'cage' | 'cage-recover'
    | 'issen-recover' | 'tsuki-recover' | 'harai-recover'
    | 'issen-nihil'
    | 'thor-dash-windup' | 'thor-dash-move' | 'thor-dash-recover'
    | 'idol-aim-windup' | 'idol-aim' | 'idol-aim-recover'
    | 'idol-fan-windup' | 'idol-fan' | 'idol-fan-recover'
    | 'idol-roll-windup' | 'idol-roll' | 'idol-roll-recover'
    | 'idol-punch-windup' | 'idol-punch' | 'idol-punch-recover'
    // v0.25.2613(バッチ3・idolのMAX化): 狙撃線/追尾弾/休符。詳細は src/utils/idolTick.ts。
    | 'idol-snipe-windup' | 'idol-snipe' | 'idol-snipe-recover'
    | 'idol-orb-windup' | 'idol-orb-recover'
    // v0.25.3442(社長指示): 手榴弾技(プレイヤーの手榴弾と同じ仕様の投擲)。
    // v0.25.3444(社長指示「バックロールしながら手榴弾を投げる」): 'idol-nade'=投擲と同時の後方ロール実行域。
    | 'idol-nade-windup' | 'idol-nade' | 'idol-nade-recover'
    // 社長指示2026-10-20(大ジャンプ→即・追尾弾): しゃがむ(その場)→空中(地面の座標が着地点へ・高さは絵だけ)。
    // 着地の瞬間に idol-orb-windup(溜めは短い)へ。着地にダメージは無い=語尾 '-windup' を付けない(赤い予告の語尾規則に乗せない)。
    | 'idol-leap-crouch' | 'idol-leap'
    | 'idol-rest'
    // PACING_PUZZLE.md §6.38 B2: バス停(変異・bounty-ranged)の技。
    // laser-windup/laser-fire/laser-recover/laser-broken は usesMimirLaser 経由でミーミルと共有
    // (§6.38 B0のLASER-TRACK一般化。同じ状態名を使うことでgameStore側の中断/描画が両者へ自動で効く)。
    // br-push-* = 近接されたら押しのけ(小KB・カウンター可)。
    | 'br-push-windup' | 'br-push' | 'br-push-recover'
    // §6.38 v12(バス停「三段突き」・社長指示2026-08-15+社長裁定2026-08-15): 中距離の詰め技。
    // br-triple-windup(溜め900ms・ボス静止)→ br-triple-1/2/3(左→中→右の3段突き。各段の末尾で
    // hitCapsuleを積む)→ br-triple-recover(硬直)。角度・タイミングは src/utils/bountyTriple.ts
    // (判定/描画の単一の出どころ)。
    | 'br-triple-windup' | 'br-triple-1' | 'br-triple-2' | 'br-triple-3' | 'br-triple-recover'
    // v0.25.3519(社長指示「バス停の近距離の台本は、押しのけ と バックロール→三段つき にする」):
    // 近距離の台本その2の1手目=後方ロール。**攻撃ではない移動**なので溜め(windup)は持たない
    // (=カウンター対象にもしない)。ロールが明けたらそのまま三段突きの溜めへ繋ぐ。
    | 'br-roll'
    // PACING_PUZZLE.md §6.38 B2: 馬乗り(変異・bounty-melee)の技。
    // bm-charge-* = 突進(werewolfのwindup→charge流用・流星ライン予告・カウンター可)。
    // bm-combo{1,2,3}-* = 3段コンボ(速→速→遅)。bm-snipe-* = 輸入=懲罰狙撃(idolのsnipe流用)。
    | 'bm-charge-windup' | 'bm-charge' | 'bm-charge-recover'
    // 社長指示v0.25.3473: ダッシュ後の360度ムチ振り(突進の着地点でそのまま薙ぎ払う)。
    | 'bm-whip360-windup' | 'bm-whip360'
    | 'bm-combo1-windup' | 'bm-combo1-recover' | 'bm-combo2-windup' | 'bm-combo2-recover'
    | 'bm-combo3-windup' | 'bm-combo3-recover'
    | 'bm-snipe-windup' | 'bm-snipe' | 'bm-snipe-recover'
    // PACING_PUZZLE.md §6.38 B2b: 鋏(変異・bounty-balance)の技。
    // bb-sweep-* = 薙ぎ払い(近・drawAngelZoneCapsule+T3・カウンター可)。
    // leap-windup/-air/-recover = 跳びかかり(遠・pumpkinの数値を読みbossState側で再実装=v2 A節の掟
    // 「跳躍はpumpkinのaiPhase機構を流用せず-windup/-air/-recoverとしてbossState側に再実装」)。
    | 'bb-sweep-windup' | 'bb-sweep' | 'bb-sweep-recover'
    // ★v0.25.3580 鋏の薙ぎ3連発(社長指示「単発と3連発で分ける」・bm-comboと同じwindup→step recover型)
    | 'bb-triple1-windup' | 'bb-triple1-recover' | 'bb-triple2-windup' | 'bb-triple2-recover' | 'bb-triple3-windup'
    // ★v0.25.3581 鋏の近距離台本「バックロール→高速弾→飛びかかり」(社長指示。ロールは移動のみ・弾の後はleap-windupへ)
    | 'bb-backroll' | 'bb-quickshot-windup' | 'bb-quickshot-recover'
    // ★v0.25.3584 舞妓のバックロール(社長指示。移動のみ・明けたら手毬打ちへ)
    | 'mk-backroll'
    // ★v0.25.3592 ラフィのロール台本(社長指示「バックロール追加。その後刃を2発高速で飛ばしてくる技」)
    | 'backroll' | 'quickblades-windup' | 'quickblades-recover'
    | 'leap-windup' | 'leap-air' | 'leap-recover'
    // PACING_PUZZLE.md §6.38 B2b: 舞妓(変異・bounty-maiko)の技。全技=毬(v5.1)。
    // mk-naginata* = 毬の薙ぎ(型A単発/型B2連=mk-naginata1・mk-naginata2)。mk-spin* = 毬回し
    // (自分中心円・AOE_TELEGRAPH_AUDIT登録対象)。mk-suiu* = 水鳥乱舞(型B専用・3連バウンド)。
    // mk-boom* = 手毬打ち(遠距離・ブーメラン軌道)。mk-repose = HP50%型切替時の短い舞い直し硬直。
    | 'mk-naginata-windup' | 'mk-naginata-recover'
    | 'mk-naginata1-windup' | 'mk-naginata1-recover' | 'mk-naginata2-windup' | 'mk-naginata2-recover'
    | 'mk-spin-windup' | 'mk-spin' | 'mk-spin-recover'
    | 'mk-suiu-windup' | 'mk-suiu-hop1' | 'mk-suiu-hop2' | 'mk-suiu-hop3' | 'mk-suiu-recover'
    | 'mk-boom-windup' | 'mk-boom-out' | 'mk-boom-back' | 'mk-boom-recover'
    | 'mk-repose'
    // PACING_PUZZLE.md §10(EXボス「フィル(変異体)」・バッチ2): 州名は全て新設 `phill-<move>-*`
    // (§10-12#7・既存州名の再利用禁止)。実在13技(番号は§10-13により14まで進むが#13は落とされている)。
    | 'phill-lightrain-windup' | 'phill-lightrain-active' | 'phill-lightrain-recover'
    | 'phill-lancefan-windup' | 'phill-lancefan-active' | 'phill-lancefan-recover'
    | 'phill-wingslash-windup' | 'phill-wingslash-active' | 'phill-wingslash-recover'
    | 'phill-wingthrust-windup' | 'phill-wingthrust-active' | 'phill-wingthrust-recover'
    | 'phill-wingcombo-windup' | 'phill-wingcombo-active1' | 'phill-wingcombo-gap' | 'phill-wingcombo-active2' | 'phill-wingcombo-recover'
    | 'phill-summon-windup' | 'phill-summon-recover'
    | 'phill-goldring-windup' | 'phill-goldring-active' | 'phill-goldring-recover'
    | 'phill-judgment-windup' | 'phill-judgment-active' | 'phill-judgment-recover'
    | 'phill-cage-windup' | 'phill-cage-active' | 'phill-cage-recover'
    | 'phill-meteor-windup' | 'phill-meteor-active' | 'phill-meteor-recover'
    | 'phill-ringtoss-windup' | 'phill-ringtoss-out' | 'phill-ringtoss-back' | 'phill-ringtoss-recover'
    | 'phill-dive-windup' | 'phill-dive-fall' | 'phill-dive-recover'
    | 'phill-feathershot-windup' | 'phill-feathershot-recover'
    // research/MUTANT_HERO.md: 英雄(変異)。技の種類は heroMove、段は heroStep が持つ(州は技をまたいで共通)。
    | 'hero-idle' | 'hero-turn' | 'hero-roar' | 'hero-flinch' | 'hero-windup' | 'hero-motion' | 'hero-strike' | 'hero-recover'
    | 'hero-ascend'; // 社長指示2026-10-05: 全回復で昇天(5秒・何も通らない・消える)
    // research/GHOST_BOSS.md v6: 幻影(guardian-phantom)の `gp-*` 州は**全廃**した。
    // 予告(windup)も硬直(recover)も持たない=プレイヤーと同じ即発なので、bossState を使わない
    // (=幻影に対してプレイヤーのカウンターは成立しない。弾の打ち返しだけが残る、が v5/v6 の裁定)。
  bossStateUntil?: number;   // 現フェーズ終了 gameTime(ms)
  // PACING_PUZZLE.md §6.38 B2b(v6 C-1・変則ディレイの予告同期): 抽選した溜め時間が技ごとに変わる
  // 技(舞妓の毬の薙ぎ/毬回し=マルギット型2択ランダム)は、bossStateUntilだけでは実際の溜め長を
  // 逆算できない(=描画が進行度を出せない)。この技だけ、windup開始時のgameTimeを併記する。
  // 描画はtelegraphProgress01(now, bossWindupStartAt, bossStateUntil)で導出する(*_VIS複製定数を
  // 作らない・v6 C-1の掟)。固定長のwindupはbossStateUntilだけで足りるため未設定のままでよい。
  bossWindupStartAt?: number;
  bossNextActionAt?: number;
  // ★開幕の間合い調整ターン(社長指示2026-08-26「ボスと出会ってすぐに技出すの禁止。最初は3秒くらい
  // 自分の得意な間合いに調整しにいくターン」・v0.25.3949): 交戦の立ち上がり(directorTick)で1回だけ
  // 打刻し、bossNextActionAt / aiReadyAt(城ボス)を +BOSS_OPENING_HOLD_MS(3000)へ押し出す。
  // undefined=まだ出会っていない。個体ごとに一度きり(ヒステリシス再進入では繰り返さない)。
  bossOpeningHoldAt?: number; // 次に特殊行動(burst/radial/dash)を抽選できる gameTime(ms)
  // 剣を振るボスの「踏み込み」(社長指示v0.25.3524)。判定はロック済みで動かないまま、**本体だけ**を
  // 判定の手前まで慣性つきで詰める(=剣の絵が判定に届くようにする。難易度は変えない)。
  // 計画は技の溜めの終盤で1回だけ立て、以後は時計から位置を引く。**持ち時間で自然に切れる**ので、
  // 技が中断される多数の出口で消して回る必要が無い(src/utils/swordLunge.ts の掟)。
  bossLunge?: SwordLungePlan;
  // バス停(bounty-ranged)のポツポツ撃ちの直近発射時刻(gameTime)。描画専用=構えの標識を出す合図
  // (社長指示v0.25.3443「弾はバス停の先から」・発射起点はbountyTick側)。判定には使わない。
  lastRangedShotAt?: number;
  // 攻撃開始時に確定した短い連携台本の残り。各recoverで先頭を消費し、空になった時だけ通常硬直へ戻る。
  bossScriptQueue?: string[];
  // ★カウンターで「出していた1手だけ」を終わらせる受け渡し(社長指示2026-10-01・counterCut.ts)。
  // 爆風/帯のパリィ(combatTick)が立て、各ボスの制御(裏ボス/天使/アイドル/賞金首)が次のフレームで
  // 引き取って下ろす。時計ではなく旗にしてある(凍結で繰り下げる対象ではないため)。
  bossMoveCutPending?: boolean;
  // ★カウンターで1手を終えた後、間が明けたら**台本の残り(bossScriptQueue)から再開する**印。
  // 追跡(chase)の抽選は通常この台本を上書きして新しく組むので、この印がある時だけ残りを先に出す。
  bossScriptResume?: boolean;
  bossLeashSince?: number;  // フィールドボスが離脱距離の外に出続けた起点(gameTime)。3秒予兆用
  // PACING_PUZZLE.md §6.38(賞金首・B1): 直近で「交戦中」だった gameTime(bountyEngagedNow参照)。
  // 滞在1分(BOUNTY_LINGER_MS)の起点=これ(未設定ならspawnedAt)。交戦中は毎フレーム現在時刻へ更新。
  bountyLastEngagedAt?: number;
  // 滞在満了→帰巣完了後にフェード退場を開始した gameTime。未設定=退場中でない。
  bountyDepartAt?: number;
  // PACING_PUZZLE.md「★賞金首の活動限界と帰巣ヒステリシス」★v2(社長裁定2026-08-22「半径は敵を
  // 起点としたい」): 活動限界(**巣 homeX/homeY から BOUNTY_ACTIVITY_RADIUS_FROM_HOME_PX**)を
  // 超えて**追跡を打ち切り帰巣中**か。true の間は
  // **被弾では交戦に戻らない**(プレイヤーが BOUNTY_AGGRO_RANGE_DEFAULT 以内へ近づいた時だけ戻る)。
  // 判定の正本は src/utils/bountyTick.ts の decideBountyLeash(純関数)。
  bountyHoming?: boolean;
  // research/MUTANT_HERO.md(英雄(変異)・中立の騎馬ボス)。heroTick.ts だけが書く。
  heroMove?: import('../utils/heroScript').HeroMoveKey;
  heroStep?: number;
  /** 今の州に入った gameTime(絵の進みと予告の進みの起点)。 */
  heroStateAt?: number;
  /** 今の段の当たる時刻(gameTime)。予告はここで消え切る。 */
  heroHitAt?: number;
  /** 今の段の当たりの形(溜め開始で決めて動かさない)。描画はこれを読んで赤い予告を出す。 */
  heroShape?: import('../utils/heroScript').HeroShape;
  /** 動きの始点と終点(踏み込み・跳躍・走り)。 */
  heroFromX?: number; heroFromY?: number; heroToX?: number; heroToY?: number;
  /** 狙っている相手('player' / 'ghost' / 敵のid)と、変えない期限。 */
  heroTargetId?: string;
  heroTargetUntil?: number;
  /** 左右の向き(1=右・-1=左)。描画はこれで反転する。 */
  heroFaceX?: 1 | -1;
  /** 佇み: 次に歩いて移る点と時刻。 */
  heroLoiterX?: number; heroLoiterY?: number; heroLoiterAt?: number;
  /** 後半(HP半分から)に入ったか。 */
  heroPhase2?: boolean;
  /** 直前の技の結果(休みの長さ)。 */
  heroLastMove?: import('../utils/heroScript').HeroMoveKey;
  /** 今の技でだれかに当たったか(つなぎと休みの判定)。 */
  heroHitSomething?: boolean;
  /** 鼻息の次の時刻(佇みの合間)。 */
  heroSnortAt?: number;
  /** プレイヤー(本人の攻撃)から最後に削られた gameTime。帰巣の判定に使う。 */
  heroPlayerHitAt?: number;
  /** 守護霊から / 誰からか分からない被弾(雑魚など)で最後に削られた gameTime(社長裁定2026-10-05「攻撃されると気付く」)。 */
  heroGhostHitAt?: number;
  /** 英雄の昇天に見とれて立ち止まる期限(Date.now)と、向く先(英雄の中心x)。社長裁定2026-10-05「3は代案がおもろい」。 */
  aweUntil?: number;
  aweFaceX?: number;
  heroMobHitAt?: number;
  /** research/MUTANT_HERO.md §2-1(社長指示2026-10-04): 本編の英雄はデンジャーゾーンの真ん中の輪(半径=この値・原点中心)を
   * 反時計回りに周回する。undefined=周回しない(対策室・ボステストの強制出現)。 */
  heroPatrolR?: number;
  /** research/LIBERTY_HORDE.md: 旗手の周回の半径(原点中心)。undefined=周回しない(対策室・ボス戦テスト)。 */
  libPatrolR?: number;
  /** 周回の輪の中心(未設定=原点=本編の深層域の輪)。ボスモードの小さな輪は置いた場所のそば(社長「はい」2026-10-05)。 */
  libPatrolCx?: number;
  libPatrolCy?: number;
  /** 旗手が相手を見つけている間 true(止まって叫ぶ)。 */
  libAlerted?: boolean;
  /** 旗手の叫喚の溜めが終わる時刻(gameTime)。undefined=溜めていない。 */
  libScreamUntil?: number;
  /** research/LIBERTY_HORDE.md §4b: 旗振りの次に振れる時刻(gameTime)。 */
  libFlagReadyAt?: number;
  /** research/LIBERTY_HORDE.md §4c 矢の雨: 次に号令できる時刻・号令の構えが終わる時刻(gameTime)・刺さった矢(描画用)。 */
  libVolleyReadyAt?: number;
  libVolleyCastUntil?: number;
  /** 号令を始めた時刻(gameTime)=号令の絵(`-volley`)のコマの起点。 */
  libVolleyCastAt?: number;
  libArrowStuck?: { x: number; y: number; at: number; tilt: number }[];
  /** research/ASTRONAUT_HORDE.md §3: 浮遊のコマ(0..10)・コマの持ち越し(ms)・ピンポンの向き。 */
  astroHoverFrame?: number;
  // research/WRAITH_MUTANT.md: 亡霊の叫びの溜めの始まり(gameTime・居る間は叫び中)/ワープの消え始め(gameTime)/ワープ中=当たらない(照準・弾・爆風・damageEnemy の入口が見る)/漂いとコマの個体ごとの位相。
  wraithScreamAt?: number;
  /** research/LAKE_LORD.md: 湖の主の状態(utils/lakeLordTick だけが書く・描画は utils/lakeLordScript.lakeLordLook で読む)。 */
  lakeLord?: LakeLordFields;
  /** research/WRAITH_MUTANT.md §15: 召喚(コウモリを呼ぶ)の溜めの始まり(gameTime)。叫びと同じモーションだが予告・判定は無い。 */
  wraithSummonAt?: number;
  /** §15: 亡霊に呼ばれたコウモリ(描画=置き場所の地面から這い上がる・spawnedAt 起点。判定・扱いは普通の雑魚)。 */
  wraithSummoned?: boolean;
  /** §17: 亡霊の指差しで置かれた時刻(gameTime)。WRAITH_FORCE_WINDOW_MS の間、入る前の条件を飛ばしてその型の攻撃へすぐ入る。 */
  wraithForcedAt?: number;
  wraithWarpOutAt?: number;
  wraithPhased?: boolean;
  wraithPhase?: number;
  /** §11: 指差しの腕を上げ始めた時刻(gameTime・居る間は指差し中)/下ろし始めた時刻/どちらの技か。 */
  wraithPointAt?: number;
  wraithPointLowerAt?: number;
  wraithPointKind?: 'fling' | 'curse';
  astroHoverAcc?: number;
  astroHoverDir?: 1 | -1;
  /** §4: 投げ始め(gameTime)と投げている物。undefined=投げていない。投げの絵のコマと手を離す時刻の起点。 */
  astroThrowAt?: number;
  astroThrowKind?: 'missile' | 'flag' | 'debris' | 'meteor' | 'bouquet';
  /** §7: 対策室・ボス戦テストの小さな輪(中心・半径)。undefined=本編の POI 巡回。 */
  astroRingCx?: number;
  astroRingCy?: number;
  astroRingR?: number;
  /** バット男(取り巻き)が属する旗手のID。★既存の bountyEscortId は使わない(親の退場で一掃する意味を持つため)。 */
  hordeLeaderId?: string;
  /** 取り巻きの状態: follow=列に並ぶ / chase=通常AIで向かう / return=列の自分の位置へ戻る。follow/return は通常AIを素通り。 */
  hordeState?: 'follow' | 'chase' | 'return';
  /** 列の何番目か(0〜4)。 */
  hordeSlot?: number;
  /** 補充されたバット男(=何も落とさない・社長裁定)。 */
  hordeRefill?: boolean;
  /** 去る時刻(巣で60秒だれも来ない → 画面の外へ駆け去る)。 */
  heroDepartAt?: number;
  // PACING_PUZZLE.md §6.38 B2(バス停「取り巻き召喚」): この敵が賞金首の取り巻きなら親bounty.idを持つ
  // (交戦開始時に1回だけ2体・再召喚なし)。bountyTick.tsが賞金首の退場時にこのidを一緒に片付ける。
  bountyEscortId?: string;
  // §6.38 v12(バス停「三段突き」・社長裁定2026-08-15#3「溜め明けに一括ロック」): 真ん中の突きが
  // 狙う方向(radians)を溜め明けに1回だけ確定して持たせる(以後の3段は追尾せず、この値だけを読む=
  // src/utils/bountyTriple.ts brTripleAnglesの単一の出どころ)。判定(bountyTick.ts)と描画
  // (pixiScene.ts)の両方がここを読む。
  bountyTripleAng?: number;
  bossBurstLeft?: number;    // 3連発の残弾
  bossBurstNextAt?: number;  // 次の1発の gameTime(ms)
  // PACING_PUZZLE.md §6.28-21(バッチM53/M55/M57・ロットL2): ミゲル/ジブリル/ラフィへ追加した新技1つずつの
  // 専用クールダウン(gameTime ms)。既存の一般行動ゲート(bossNextActionAt)とは別枠(設計書の表がこの3技
  // だけ明記のCD値を持つため)。ウリ/スリィエル/アクラシエル(§6.28-17/18/19)はCD列が設計書に無く、
  // 既存の一般行動ゲートのみで足りる(帯の出し分けだけで駆動=新規CDフィールド不要)。
  mDashReadyAt?: number;        // ミゲル 踏み込み(dash)専用CD(6000ms)
  // ミゲル「剣雨十字」(miguelScript.ts): 専用CD(14000ms) / 十文字の最中か(縦→横の順に出す印) /
  // まだ刺さっていない剣の円の写し(ボット・守護霊の回避=botSkill.telegraphDodge が読む。予約の正本は store の
  // miguelSwordRain で、刺さる/増えるたびに angelBossTick が書き直す=判定はこの写しを読まない)。
  mSwordRainReadyAt?: number;
  mCrossCombo?: boolean;
  mSwordRainThreats?: { x: number; y: number; radius: number }[];
  jConsecrateReadyAt?: number;  // ジブリル 聖別専用CD(8000ms・Phase2)
  jTrinityReadyAt?: number;     // ジブリル 三位の槍のCD(14000ms・体力100%から)
  rSweepReadyAt?: number;       // ラフィ 薙ぎ専用CD(7000ms・Phase2)
  rFlankReadyAt?: number;       // ラフィ 挟み斬り専用CD(12000ms)
  /** ラフィ 挟み斬りの今の段(1..3)。0/未設定=挟み斬りの外(薙ぎの州 sweep-* が単発の薙ぎか、挟み斬りの何回目かを分ける)。 */
  rFlankStep?: number;
  // PACING_PUZZLE.md §6.28-5/7/9(バッチM54/M56/M58・ロットL3): 裏ボス3体の新技1つずつの専用CD
  // (ジャイアントのgStompReadyAt等と同じ作法。既存のBOSS_ACTION系一般ゲートとは別枠)。
  mimirBiteReadyAt?: number;    // ミーミル 群体の噛みつき専用CD(6000ms)
  // PACING_PUZZLE.md §6.33(LASER-TRACK): 弱点窓で中断された時だけ課すレーザーCD(8000ms)。
  // 通常成功時は従来どおりCDなし(=このフィールドは中断時のみ前へ進む)。
  mimirLaserReadyAt?: number;
  jormCoilReadyAt?: number;     // ヨルムンガルド うねり専用CD(7000ms・Phase2)
  // research/JORM_DANMAKU.md: 弾幕技の状態。jormSlamAt=導入の開始時刻(gameTime・全段の命中時刻と赤い円はここから引く)/
  // jormSlamCount=段数(2|3)/jormSlamDone=叩き終えた段数/jormDanmakuReadyAt=弾幕2種で共有のCD/
  // jormMouthX/Y=発射点(口・溜めの頭で固定)/jormWaveAt=弾幕の撃ち始め(gameTime)/jormWaveTheta0=波の最初の向き/
  // jormRainLobs=打ち上げた光弾(着弾で外向きに撒く。判定なし=描画は弧と影だけ)。
  jormSlamAt?: number;
  jormSlamCount?: number;
  jormSlamDone?: number;
  jormDanmakuReadyAt?: number;
  /** ★台本「潜行」(utils/jormBurrow.ts)のCD明け時刻(gameTime)。潜り始めで張る。 */
  jormBurrowReadyAt?: number;
  /** ★潜行: 半分を切った後の確定の1回を済ませたか(以後は抽選)。 */
  jormBurrowFirstDone?: boolean;
  /** ★潜行: 止める効果で切られた=出現したら叩きつけをせずに終える(useGameLoop の frozen の枝が立てる)。 */
  jormBurrowCut?: boolean;
  /** ★潜行: 出て叩きつけの溜めに入った時刻(gameTime)。この後しばらく本体の接触を外す(utils/jormBurrow.jormBurrowContactOff)。 */
  jormBurrowEmergedAt?: number;
  jormMouthX?: number;
  jormMouthY?: number;
  jormWaveAt?: number;
  jormWaveTheta0?: number;
  jormRainLobs?: { fromX: number; fromY: number; x: number; y: number; launchAt: number; landAt: number }[];
  // 弾幕C「凍てつく牙」(§10): 輪ごとの放った時刻(gameTime)・中心(放った瞬間の相手の位置)・何回目か・
  // 最初の牙の角・牙の弾ID(結晶する前は空。相手の真上で飛ばした枠は '')・飛び出し済みか。
  // ミーミルの紫の車輪(research/MIMIR_WHEEL.md): 溜めの頭の時刻(gameTime・角度関数の t=0)・最初の角・回る向き・
  // 追跡弾を撃つ変化か(溜めの頭のフェーズで決めて持つ)・次に撃てる時刻(CD)。
  mimirWheelAt?: number;
  // スカジの氷の格子(research/SKADI_LATTICE.md): 今の段の番号(0始まり)・全段数(溜めの頭のフェーズで決めて持つ)・
  // 段の中心(段の溜めの頭のヘイトの相手の位置)・4本側の向き・次に撃てる時刻(CD)。
  skadiLatticeStage?: number;
  skadiLatticeStages?: number;
  skadiLatticeCx?: number;
  skadiLatticeCy?: number;
  skadiLatticeSide?: 1 | -1;
  skadiLatticeReadyAt?: number;
  mimirWheelTheta0?: number;
  mimirWheelDir?: 1 | -1;
  mimirWheelHoming?: boolean;
  mimirWheelReadyAt?: number;
  /** 変化の追跡弾を何発撃ったか(撃つ時刻は mimirWheelShotOffsetMs)。 */
  mimirWheelShots?: number;
  /** 最後に当たったレーザーの番号と時刻(gameTime)。1本の通過で当たるのは1回=近くで止まっていても1本で2回当たらない。 */
  mimirWheelLastHitK?: number;
  mimirWheelLastHitAt?: number;
  /** 舞妓の手毬打ち: 往路で味方の盾に触れて弾かれた時刻(gameTime)と、その時の進み具合(0〜1)。復路の位置式(utils/maikoBoom)が読む。投げ始めで消す。 */
  boomBounceAt?: number;
  boomBounceP0?: number;
  jormFreezeRings?: { emitAt: number; cx: number; cy: number; ring: number; theta0: number; ids: string[]; launched: boolean[] }[];
  skadiCageReadyAt?: number;    // スカジ 氷結の檻専用CD(12000ms・Phase3)
  // スカジの氷の連射(volley・社長指示2026-11-30): 弾3連と同じ州(aim-burst→burst→burst-recover)を通る印・
  // 溜めの頭の時刻・1発目の時刻(弾と刃の時刻はここから引く)・置いた刃の本数・次に撃てる時刻(CD)。
  skadiVolley?: boolean;
  skadiVolleyStartAt?: number;
  skadiVolleyT0?: number;
  skadiVolleyBlades?: number;
  skadiVolleyReadyAt?: number;
  // スカジ: 直前に始めた技(skadiScript.skadiNeutralDelayMult が次の技までの待ちの倍率を引く)。'ice+blade'=体力半分未満の同時。
  skadiLastMove?: string;
  // ★今日の新技の先振り(utils/newMovePreRoll.ts・社長指示2026-11-30「ちゃんとバラして」)。7体共通の欄:
  // 新技の数え始め(最後に出した時刻/出せるようになった時刻・gameTime)と、直前に始めた技が新技だったか。
  newMoveSinceAt?: number;
  newMoveWasLast?: boolean;
  // スカジ: 体力半分未満の「氷塊+氷の刃の同時」(skadi-ice 州で氷塊と並べて刃も置く)。刃の残り本数と次に置く時刻。
  skadiTwin?: boolean;
  skadiTwinBladeLeft?: number;
  skadiTwinBladeNextAt?: number;
  // スカジの氷の連射の反動(描画だけが読む・判定は不変): 撃った時刻(gameTime)・反らせる向き(狙いの逆の単位ベクトル)・量。
  skadiRecoilAt?: number;
  skadiRecoilDx?: number;
  skadiRecoilDy?: number;
  skadiRecoilPx?: number;
  skadiRecoilSinkPx?: number;
  // ボス級の「体力半分未満で CD7割」が前のフレームで効いていたか(跨いだ瞬間の合図用・utils/bossLowHpCd)。
  bossLowHpCdOn?: boolean;
  // research/THOR_ISSEN_REWORK.md §4: トール「突進」専用CD(6000ms・ミゲルの mDashReadyAt と同じ作法)。
  thorDashReadyAt?: number;
  /**
   * research/THOR_ISSEN_REWORK.md §1-3(必中一閃)。**★これは「フラグ」であって期限ではない。**
   * 無の境地(紫円)の中で近接を振られて**即発動した** `issen-dash` の間だけ 0 より大きい値が入る
   * (入れている数字はダッシュの終了時刻=記録用。**判定でこの値を gameTime と比較してはいけない**——
   * v0.25.3784 の検収監査で、比較していたために**州の最終フレームだけ**必中が切れて
   * 「必中なのに Counter! が出る」off-by-one になっていた。判定は `isGuaranteedIssenNow` の
   * **有無だけ**を使う)。
   * 立っている間、`issen-dash` の被弾解決は `player.counterWindowEnd` を**見ずに** damagePlayer へ直行する
   * (= 引き金になった振りが開けたカウンター窓で必中一閃が弾かれるのを防ぐ)。
   * 通常の一閃(赤予告を経たもの)では**立てない**=従来どおりカウンターできる。
   * `issen-dash` を抜ける時に必ず 0 へ落とす(次の技がカウンター不能にならないように)。
   */
  issenGuaranteedUntil?: number;
  // §6.28(バッチM55/M58/M61-63): フェーズを持つ新規ボス(ジブリル/ラフィ/ウリ/スリィエル/アクラシエル)
  // 共通のHP段階トラッカー(ジャイアント専用のgiantPhaseとは別・無改変)。値の意味・閾値は各ボスのtick関数側。
  bossPhase?: 1 | 2 | 3;
  bossPhaseFlashUntil?: number;
  // §6.28-18(バッチM62): スリィエルの環(suriel-ring)の現在位置(world座標・中心)。待機中は頭上へ
  // 追従、攻撃中は本体から離れて移動する。Phase2(HP50%以下)で2本目=ring2。undefinedの間は
  // pixiScene側が本体直上のデフォルト位置を補う。
  ringX?: number;
  ringY?: number;
  ring2X?: number;
  ring2Y?: number;
  /**
   * 環の射出 Phase2 の2本目(社長指示2026-11-30「2本目を0.5秒ずらして」)。技の開始時に決める
   * 展開の始点/終点。時刻は aiStartedAt(=技の開始)+surielScript.surielRingshotTimes(…, SURIEL_RING2_DELAY_MS)。
   * undefined=2本目なし(Phase1)。
   */
  surielRing2?: { fromX: number; fromY: number; toX: number; toY: number };
  /**
   * 四重の金環(社長指示2026-11-30)。技の開始時に決める4周の形(surielScript.surielQuadLaps)と
   * 今の周(0始まり)・各周の環の回り始めの角度(surielScript.surielQuadStartAngles)・1周目の溜めの始めの環の位置。
   */
  surielQuad?: {
    laps: { cx: number; cy: number; radius: number; inner: number; outer: number }[];
    lap: number; startAngs: number[]; fromX: number; fromY: number;
  };
  /** 四重の金環の専用CD(game time)。 */
  surielQuadReadyAt?: number;
  // §6.28-19(バッチM63): アクラシエル放射棘の「空きセクター」を溜め開始時にロックするビットマスク
  // (8方向=bit0..7、1=空き)。掟W4(テルを出したら必ず撃つ)のため実行まで固定する。
  spikeGapMask?: number;
  acrasielPlan?: AcrasielPlan;
  acrasielStateAt?: number;
  acrasielCounterWindowEnd?: number;
  // ★v0.25.4198: カウンターで入った硬直が明けるまでの時刻(gameTime)。この間は本体接触で
  // 再カウンターを成立させない。無いと「カウンター→硬直→硬直中の接触でまたカウンター」が
  // 無限に続き、speed:0で動かないアクラシエルは近接を振り続けるだけで何もできずに落ちる。
  acrasielCounterLockUntil?: number;
  // v0.25.3204(社長指示「ランタン、1秒置きに3本発射」): ジブリルのランス=飛行中ランタンの一覧。
  // dir=進行方向(rad)・bornAt=射出時刻・firedUntil=ビーム表示終了時刻(undefined=まだ飛行中)。
  // 更新はangelBossTick(lance-windup)のみ。pixiSceneは読んで赤ライン/ランタン/ビームを描くだけ。
  // estFireAt=発射予定時刻の見積もり(★v0.25.3588: 予告帯の流星を「消え切り=発射」に同期させる描画用)
  lanceLanterns?: { x: number; y: number; dir: number; bornAt: number; firedUntil?: number; estFireAt?: number }[];
  /**
   * ジブリルの三位の槍(分身して3本同時のランス)。書き手は angelBossTick(runJibrilTick)だけ。pixi は読んで描くだけ。
   * 偽物2体は**この記録の中だけに居る絵**(敵の一覧に居ない=当たり判定・被弾判定・体勢・HPを持たない)。
   * 時刻は全て gameTime。verts[bodyIdx] が本体の出る頂点・それ以外が偽物。ends[i]=その頂点から中心を通って縁に出た所(ランスの終点)。
   * fadeOutAt=偽物が消え始めた時刻(投げ終わり/中断)。消え切ったらこの記録ごと消える。
   */
  jibrilTrinity?: {
    startAt: number; hideAt: number; appearAt: number; shownAt: number; fireAt: number;
    cx: number; cy: number; fromX: number; fromY: number;
    verts: { x: number; y: number }[]; ends: { x: number; y: number }[]; bodyIdx: number;
    placed?: boolean; firedUntil?: number; fadeOutAt?: number;
  };
  /**
   * research/TELEGRAPH_FIXES.md N01: 裏ボスの突進(bossState 'dash')の**今の速度**(px/秒・向き×速さ)。
   * 向きは useGameLoop の bossRef(描画から見えない)で毎フレーム寄せているので、走りの間だけ既存の patch に
   * 相乗りして写す(新しい set は足さない)。描画は「今の中心 + 速度 × 残りの走り時間」を曲がる線の終点にする。
   */
  hbDashVelX?: number;
  hbDashVelY?: number;
  // PACING_PUZZLE.md §10(EXボス「フィル」バッチ3・pixi描画用ミラー): 光の雨(技1)の時間差落下キューは
  // AngelBossState.phill.lightrainQueue(useGameLoopのローカルref)にしか存在せず、Pixiは store/Enemy
  // 経由でしか状態を読めない(CLAUDE.md「PixiJSはstoreを読むだけ」)ため、lanceLanternsと同じ作法で
  // Enemyへミラーする。角度所要挙動は不変(数値・タイミングは一切変えない=描画用の読み出し口を足すだけ)。
  // 更新はangelBossTick(runPhillTick)のみ。
  phillLightrainQueue?: { x: number; y: number; at: number }[];
  // トール専用: 旋回方向(1=時計回り/既定 -1=逆回転)。払いの予告中だけ一時的に反転する。
  bossCircleDir?: number;
  // ミゲル(ゲート2ボス)専用: 直近に「近接」ダメージを受けた gameTime(ms)。gameStore.ts の近接
  // ダメージ経路(grantMeleeKillRewards/4武器の近接分岐)だけがスタンプする(銃/爆発では発動しない)。
  // useGameLoop のミゲル専用コントローラがこれを見て、被弾後1秒だけ周回速度を上げる(社長指示)。
  meleeHitAt?: number;
  // 火炎瓶(molotov)サブウェポン: 直近に地面の火(groundFires)からDoTを受けた gameTime(ms)。
  // MOLOTOV_DOT_INTERVAL_MS(0.5秒)のスロットルに使用(複数の火に重なっても二重取りしない)。
  lastFireHitAt?: number;
  // BOT_AND_GHOST.md §2.8 G2.5(ヘイト): giantbat/idol/天使6体だけが持つ(src/utils/bossHate.ts
  // isHateTrackedBossType)。プレイヤー/ゴーストそれぞれの直近6秒ダメージ(1秒バケツ×6)と、
  // 直前の技の狙いロックで選ばれていた側(粘着×1.3の基準)。damageEnemyが被弾のたびに更新し、
  // 各ボスのwindup開始点(beginGiantMove等)がresolveBossHateAim経由で読む。
  hatePlayerBuckets?: { idx: number; dmg: number }[];
  hateGhostBuckets?: { idx: number; dmg: number }[];
  // research/ESCORT_TARGETED.md §5: 進軍NPC(軍人)ごとの直近6秒ダメージのバケツ(キー=EscortSoldier.id)。
  // プレイヤー/守護霊のバケツと同じ形・同じ6秒窓。damageEnemy(hateSource='escort:<id>')が積む。
  hateEscortBuckets?: Record<string, { idx: number; dmg: number }[]>;
  // research/HERO_DOG.md: 英雄の犬の直近6秒ダメージ(damageEnemy(hateSource='dog') が積む)。
  hateDogBuckets?: { idx: number; dmg: number }[];
  hateTarget?: HateSideKey;
  // research/ESCORT_TARGETED.md §4: 雑魚・強個体・ハンターが今追っている進軍NPCのid(粘着20%の基準・resolveEnemyTarget が読む)。
  // 既存の `escortTarget`(救助イベントの攻撃者が追う生存者のid)とは**別物**。
  targetEscortId?: string;
  // research/ESCORT_TARGETED.md §13b-1: 狙っていた軍人が倒れた時に立てる「見失い」の期限(gameTime)。
  // この間は新しい技を始めず立ち止まる(進行中の技は振り切る=倒れた軍人には当たらない)。
  escortLostUntil?: number;
  // research/ESCORT_TARGETED.md §3: 構えている噛みつき(biteAt>0)が向いている軍人のid。未設定=プレイヤーへ向けた噛み。
  // 溜めの間は向きが相手を追う(updateEnemies)ので、構え始めた相手を最後まで追わせるために持つ。
  biteAimEscortId?: string;
  // v0.25.2490(社長裁定「雑魚はプレイヤーを優先して狙う。守護霊に攻撃されたら守護霊に向く」):
  // 雑魚(非ボス)専用のゴーストヘイト終了時刻(gameTime基準)。damageEnemyがhateSource='ghost'の
  // 被弾のたびに更新し、resolveEnemyTargetが期限内ならゴーストを狙わせる。ボスはG2.5のバケツ側(上)。
  ghostHateUntil?: number;
  // research/HERO_DOG.md §5(a): 英雄の犬に噛まれた雑魚・強個体が犬を追う終了時刻(gameTime基準・噛まれるたび更新)。
  // ghostHateUntil と同じ型のハードラッチ。ボスは見ない(ボスのヘイト系は別件)。
  dogHateUntil?: number;
  // SKILL_BUILD_REDESIGN.md §28(B7): アイスショット(ice-shot)の鈍足(ボスは対象外・§28-2)。
  // gameTime < iceSlowUntil の間、移動速度に (1 - iceSlowPct) を掛ける(updateEnemies)。
  iceSlowUntil?: number;
  iceSlowPct?: number;
  // 社長指示v0.25.3299「ダン!ダン!の二段遅延」: パニッシャー巻き込みの二拍目(ダメージ+継承KB)を
  // 一拍(150ms)遅らせるための予約。At=発火時刻/Vx,Vy=発生源から継承する速度(発火時に適用)。
  punisherPendingAt?: number;
  punisherPendingVx?: number;
  punisherPendingVy?: number;
  // v0.25.3300「覚醒(Lv3)で2連まで巻き込める」: 連鎖の深度(1=巻き込まれた敵/2=その敵が巻き込んだ敵)。
  // moversの資格判定(深度<上限)に使い、KB終了時にpunisherHoppedと一緒に解除。
  punisherHopDepth?: number;
  // 社長指示v0.25.3300 ボムカウンター覚醒(Lv3): 爆発で飛ばされた敵に付く1段パニッシュ効果の窓。
  // この時刻まではパニッシャー未所持でも巻き込み元になれる(巻き込まれた側=深度1は連鎖しない)。
  bombPunishUntil?: number;
  // 社長指示v0.25.3280「グラヴィティはボスも減速させて」: 渦の半径内のボスに付く移動半減の窓。
  // tickGravityWellsが毎フレーム上書きし、bossSlowMult(全ボス移動経路の共通チョーク)が読む。
  gravitySlowUntil?: number;
  // B7: 延焼弾(incendiary-round)の燃焼DoT。gameTime < burnUntil の間、250ms tickでburnDpsTick分の
  // ダメージを受ける(tickBurningEnemies・gameStore.ts)。lastBurnTickAtがそのスロットル打刻。
  burnUntil?: number;
  burnDpsTick?: number;
  lastBurnTickAt?: number;
  // UNIQUE_WEAPONS.md §17-6b G5: 直近に燃やしたのが守護霊の炎か(刻みのヘイト・撃破を守護霊へ帰属させる)。プレイヤー側の付与で外れる。
  burnByGhost?: boolean;
  /** 熟練度(research/MASTERY.md v2.1 A-1): 燃焼を付けた側のキー(後から付けた方が勝つ)。燃焼の刻みはこのキーで包む。未指定=`none`。 */
  burnMasteryKey?: MasteryKey;
  /** 守護霊の燃焼の強さに掛けた熟練度の倍率(相手が幻影の時に刻みで打ち消す)。本人の燃焼では消える。 */
  burnMasteryMult?: number;
  // B7: 血の履帯(blood-treads)の棘(tickBloodSpikes)のDoTスロットル打刻(250ms・molotovのlastFireHitAtと同じ流儀)。
  lastSpikeHitAt?: number;
  // UNIQUE_WEAPONS.md §16-2(バッチD・錬金砲 glauncher-t2-alchemy限定): 金の石の段階(1-3・
  // src/utils/alchemyStone.ts)。破裂の範囲攻撃が当たるごとに1段階進み(nextAlchemyStoneStage)、
  // 指を離した瞬間に全段起爆して消える(gameStore.detonateAlchemyStones)。寿命は無い(敵の生存中は
  // ずっと持ち越す)——resetGame/死亡/勝利は敵配列ごと消えるので自然に片付き、武器の持ち替えは
  // setActiveWeapon側で明示的にクリアする(§16-5受け入れ条件5「持ち替えで残らない」)。
  alchemyStoneStage?: number;
  /**
   * research/NEW_GUNS.md §4(スキャンセンサー): 印の期限(gameTime)。扇に入った敵へ「今から3秒」を書く
   * (重ねても強くならない・入り直せば3秒に戻る)。倍率の読み手は utils/scanSensor.ts の純関数だけ。
   */
  scanMarkUntil?: number;
  /** research/NEW_GUNS.md §4-2: 最後に掃いた時の印の段(1〜5)。今の段は scanStacksAt で計算する(3秒ごとに1段ずつ減る)。 */
  scanStacks?: number;
  /** §4-2: 5重ねで入るクリティカル状態(ヘッドショット状態)の終わり(gameTime)。この間はスキャンが入らない・終わると重ねは0に戻る。 */
  scanCritUntil?: number;
  /**
   * ★PACING_PUZZLE.md §16-H(硬直中は全ての時計が止まる)。硬直に入った瞬間に「行動の時計」の
   * 残り(期限型)/経過(始点型)を畳んで預かる袋。書き手は `src/utils/enemyClocks.ts` の
   * `tickEnemyClockFreeze` **1本だけ**(updateEnemies の前処理から毎フレーム呼ばれる)。
   * 硬直が明けた瞬間に「明けた時刻 + 残り」で書き直して消える。
   */
  frozenClocks?: EnemyClockStash;
}

/**
 * ★§16-H の預かり袋。`gAt`/`nAt` は**最後に書き直した時刻**(gameTime系 / Date.now系)。
 * `rem` のキーはフィールド名(マップ型は `"gStageReadyAt.bite"` のようにドットで繋ぐ)。
 * 値は期限型=残りms・始点型=経過ms。
 */
export interface EnemyClockStash {
  gAt: number;
  nAt: number;
  rem: Record<string, number>;
}

// 'ghost-ally' = BOT_AND_GHOST.md G2(ゴースト助っ人・デバッグ召喚 `?ghost=1`)。**'ghost-ally'という
// 値名は意図的**: EnemyType側に既に 'ghost'(抱卵型変異体の内部id・旧称)が存在するため、同じ文字列
// 'ghost' をSummonKindにも使うと `e.type==='ghost'` と `s.kind==='ghost'` が字面上そっくりになり、
// このファイル内でも実際に混在している(取り違えのリスクが実在するため名前を分けた)。
// 他の2種と違い、移動/攻撃は gameStore.updateSummons ではなく専用の ghostDriver.ts + useGameLoop の
// 専用ブロックが駆動する(updateSummons側はkind==='ghost-ally'を素通しするだけ=既存2種は無改変)。
// 'hero-dog' = research/HERO_DOG.md: スキル「英雄」の相棒の犬(HP100固定・噛んでヘイトを取る・死ぬと10秒後に復活)。
export type SummonKind = 'normal' | 'rare' | 'ghost-ally' | 'hero-dog';
// 錬金術で召喚する味方ユニット。敵とは別配列(enemies のカウント/スポーン/勝利条件
// 等に混ざらないよう完全分離)。移動/攻撃/見た目は敵キャラの仕様を流用し、reusedType が
// その参照元(normal: zombie/werewolf/pumpkin、rare: reaper=死神ヴィジュアル)。
export interface Summon {
  /** 飼育(武器の熟練度スキル): 今この召喚の体力に掛かっている倍率(未設定=1)。割合を保って上下させるために持つ。 */
  breedingMult?: number;
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  vx?: number;
  vy?: number;
  speed: number;
  health: number;
  maxHealth: number;
  damage: number;
  kind: SummonKind;
  // kind='ghost-ally' ではこのフィールドは不使用(見た目はプレイヤーの基本テクスチャ+青白tint=
  // pixiSceneがkind==='ghost-ally'を専用分岐で描くため、敵アセットの参照元は要らない)。型の都合上、
  // 値そのものは何か入れておく(spawn側が任意のEnemyTypeを1つ置くだけ)。
  reusedType: EnemyType; // 見た目/速度の参照元
  level: number;
  createdAt: number;      // Date.now — FIFO順 + レアの10秒寿命
  expiresAt?: number;     // rare のみ
  lastHit: number;
  lastContactAt?: number; // 召喚→敵 接触ダメージの throttle
  /** 最後に噛んだ敵の中心x(描画が噛む間その敵の方を向く・社長指示2026-10-05)。 */
  biteTargetX?: number;
  /** research/HERO_DOG.md §4: 英雄の犬が噛み始めた敵のid(噛める限り・綱の内に居る限り変えない=標的のちらつき防止)。 */
  biteTargetId?: string;
  /** 英雄の犬: 跳び付き中(この時刻に噛みが届く)。undefined=跳んでいない。 */
  biteLungeUntil?: number;
  /** 英雄の犬: 現れてから一度主人の横に着いたか(着くまでは狩りに出ない)。 */
  heroDogSettled?: boolean;
  // PACING_PUZZLE.md §6.24 M48「使役」: 警察署アリーナ報酬で倒した敵の20%が復活したもの。
  // 錬金術の距離消滅(ALCHEMY_DESPAWN_DIST)を適用しない/最大1体(先着維持)の識別に使う。
  persistent?: boolean;
  // ---- kind='ghost-ally'専用(BOT_AND_GHOST.md G2)。他kindでは常にundefined ----
  ghostBossId?: string;        // 紐付いているボスのenemy.id(そのボスが居なくなったら解散)。
  ghostClass?: CharacterClass; // v0.25.2467: 絵の選択用=プロファイル計測時のクラス(無ければwarrior=ヘビーガンナー)。
  ghostName?: string;          // v0.25.2477: 頭上に出すプレイヤー名(召喚時にプロファイルsrcName ?? 現在名を搭載)。
  ghostArrivalComment?: string;   // 登場時の左上通信。召喚元プロフィールから浄化済みの文を搭載。
  ghostDepartureComment?: string; // 帰還時の左上通信。同じ守護霊の持ち主が設定した文を使う。
  ghostIsOwn?: boolean;        // v0.25.2477: 自分のプロファイル由来か(現状オフライン=常にtrue。将来オンラインで
                               // 他人のゴーストが来たらfalse=頭上の「(自分)」添え字が消える前提の構造)。
  ghostFacing?: 1 | -1;        // 向き(描画の左右反転のみ・当たり判定は不変)。
  // 登場/通常帰還の短い移動演出(gameTime基準)。演出中は専用driverが戦闘を止め、座標だけ更新する。
  // 帰還は救難信号と同じ「しゃがみ→バックジャンプ」。HP0消滅には使わない。
  ghostArrivalStartedAt?: number;
  ghostArrivalFromX?: number;
  ghostArrivalFromY?: number;
  ghostArrivalToX?: number;
  ghostArrivalToY?: number;
  ghostDepartureStartedAt?: number;
  ghostDepartureFromX?: number;
  ghostDepartureFromY?: number;
  ghostDepartureToX?: number;
  ghostDepartureToY?: number;
  ghostLastShotAt?: number;    // 銃のクールダウンゲート(ms・Date.now基準)。
  // v0.25.2830: 守護霊も独立した2人目のプレイヤーとして、プレイヤーと同じWeapon[]・リロード状態を
  // 自前で持つ。リザーブ弾だけは従来の除外4どおり非消費(空マガジンは同じ時間を掛けて満タンへ戻る)。
  ghostWeapons?: Weapon[];
  // UNIQUE_WEAPONS.md §17-6b G6: 守護霊の火炎放射器の直近の炎の向き(描画が読むだけ・プレイヤーの gameStore.flamerCone と同じ役)。
  ghostFlamerDir?: { dirX: number; dirY: number };
  ghostReloadEndsAt?: number;
  ghostReloadingWeaponId?: string;
  ghostLastMeleeAt?: number;   // 近接のクールダウンゲート(ms・Date.now基準)。
  ghostCounterPendingAt?: number;    // カウンター相当の機会が開いた時刻(undefined=機会なし)。
  ghostCounterWillAttempt?: boolean; // その機会で抽選済みの「試みるか」。
  ghostCounterArmKey?: string;       // ★検収2巡(中C): 錨を張った時のボス州(州が変われば錨を張り直す)。
  // GHOST-COUNTER-PARITY(社長指示「プレイヤーと揃えろ」): カウンターが成立しうるスイングだけの
  // クールダウン起点(ms・Date.now基準)。ghostLastMeleeAt(通常近接=600ms・不変)とは別枠
  // (ghostDriver.GHOST_COUNTER_MELEE_PERIOD_MS=プレイヤーのCOUNTER_WINDOW+COUNTER_COOLDOWNと同期)。
  ghostLastCounterAttemptAt?: number;
  // v0.25.2489(社長裁定「プレイヤーと同じ仕様になってないのは漏れ」): カウンター成立で付与される
  // 無敵の終了時刻(Date.now基準)。lastHitの被弾i-frameとは別枠(lastHitを流用すると被弾音/被弾
  // フラッシュのエッジ検知が無傷なのに誤発火するため専用フィールド)。他kindでは常にundefined。
  ghostInvulnUntil?: number;
  // v0.25.2525(GHOST-REFLECT-MELEE-SUBS・台帳§4-1「弾反射」): 守護霊のカウンター窓の終了時刻
  // (Date.now基準)。プレイヤーの `counterWindowEnd` と**同じ意味・同じ定数(COUNTER_ACCEPT_MS・v0.25.3943〜)**で、
  // 近接スイング(通常スイング/刀の一閃)を起点に開く。窓中に自分へ当たった敵弾を反射する
  // (反射のたびに COUNTER_EXTEND_PER_HIT で延長=プレイヤーと同じ連続反射)。他kindでは常にundefined。
  ghostCounterWindowEnd?: number;
  // 窓が開いた時刻(Date.now基準・描画のリングの起点)。装備で受付が延びると「終わり−定数」では開いた時刻が出ないため。
  ghostCounterWindowOpenAt?: number;
  /**
   * ★守護霊の近接の前隙(社長裁定2026-08-24・SAME_ARENA.md §7)。振り始めた時刻(**nowMs**)。
   * `MELEE_WINDUP_MS` 経過後に useGameLoop が判定を解決する。プレイヤー(`pendingSwingAt`)・
   * 幻影(`gpPendingSwingAt`)と同じ分割=「守りの窓は即・攻めは200ms後」。
   */
  gPendingSwingAt?: number;
  /** その振りがカウンター狙いだったか(前隙をまたいで運ぶ。解決時の演出/請求の出し分けに使う)。 */
  gPendingSwingWasCounter?: boolean;
  /** ★踏み込み(社長裁定2026-08-24)。プレイヤー・幻影と同じ距離/時間で標的へ滑る。無敵は無い。 */
  gLungeVx?: number; gLungeVy?: number; gLungeUntil?: number;
  // v0.25.2514(GHOST-BUILD-1・§2.11 裁定1): 召喚時に載せる「計測時ビルドの写し」。ゴーストの武器・
  // スキル・装備・クリ率はこれから復元する(欠損=旧プロファイル→召喚時のプレイヤー装備へフォールバック)。
  ghostBuild?: PlayerBuildSnapshot;
  // v0.25.2518(GHOST-KATANA-WIRE・裁定2「共有方式」): 刀の一閃/ワイヤーアンカーの状態機械を
  // **プレイヤーと同じ1つの型**(DashLocomotionState)で持つ。プレイヤーはPlayer直付け、守護霊はここ。
  // これで既存の状態機械(katanaDashUntil/wireDashUntil系)の主語をゴーストへ差し替えられる
  // (ゴースト用の簡易モデルは作らない)。undefined=まだ一度も使っていない(=全ゼロ相当)。
  ghostDash?: DashLocomotionState;
  // 被弾ノックバック(監査項目7・プレイヤーのdamagePlayerと同式: PLAYER_KNOCKBACK_SPEED/MSで
  // ダメージ源から弾かれ、updateSummonsが減衰しながら消化する)。他kindでは常にundefined。
  knockbackVx?: number;
  knockbackVy?: number;
  knockbackUntil?: number;
  // ---- G2.6(サブウェポンのオーナー抽象化) ----
  ghostSubClaim?: boolean;     // 「次のサブ発動1回」をゴーストがオーナーとして使う予約。
  ghostLastSubUseAt?: number;  // ゴーストが最後にサブを実際に使った時刻(ms・Date.now基準)。
  // §2.11追補(v0.25.2541・GHOST-SAME-SPEC): 守護霊は**独立した2人目のプレイヤー**なので、
  // サブウェポンのCD/チャージ/分身の枠も**主語ごと**に持つ(旧「1つの財布」=プレイヤーの
  // subWeaponCooldowns 共有は廃止)。型はプレイヤーと同じもの=ゴースト専用の別モデルは作らない。
  // undefined = まだ一度も使っていない(=空=全サブ即使用可。実プレイヤーの参戦と同じ)。
  ghostSubWeaponCooldowns?: Partial<Record<SubWeaponKey, number>>; // ゴースト自前のサブCD帳簿(gameTime基準)
  ghostShadowClone?: ShadowCloneState;   // ゴーストが出した分身(プレイヤーの store.shadowClone と同型・同ルール)
  ghostSensorMineCharges?: number[];     // ゴースト自前のセンサー地雷チャージ(回復待ちreadyAtの配列)
  // ---- G4b(BOT_AND_GHOST.md §2.9(4)): 技への反応ロール(ghostDriver.GhostMoveRollの持ち越し) ----
  // 型はghostDriver.tsのGhostMoveRollと同形(このファイルはutilsをimportしない=循環回避でフラットに持つ)。
  ghostMoveRollKey?: string;                                      // 進行中の技キー(undefined=技なし)
  ghostMoveRollDecision?: 'counter' | 'dodge' | 'tank' | 'fallback'; // その技へのロール結果
  ghostMoveRollAt?: number;                                       // ロールした時刻(ms・Date.now基準)
  // ---- §2.12(1) 反応遅延(v0.25.2529): 危険(ボスの予告/回避対象の脅威)を最初に認知した時刻
  // (ms・Date.now基準)。ここから計測 reactionMs(100-800clamp)経過して初めて回避を始める。
  // GHOST-BULLET-TECH A(v0.25.2543): 危険が消えても GHOST_DANGER_MEMORY_MS の間は認知を保つ
  // (=反応遅延は危険エピソードにつき1回だけ)。記憶が切れた tick で undefined へ戻る。
  ghostDangerSeenAt?: number;
  ghostDangerLastAt?: number; // 最後に危険が見えた時刻(記憶の失効起点)
  // §2.12追補(v0.25.2534): オービット(ボス正対の横流れ)の旋回方向。持ち越して低確率で反転。
  ghostOrbitSign?: 1 | -1;
  // GHOST-BULLET-TECH B(v0.25.2543): 計測で「苦手」(tank)と出た弾技の技キーと、その弾を避けない期限。
  ghostTankedBulletKey?: string;
  ghostTankedBulletUntil?: number;
  // ---- GHOST-CMD-2A(BOT_AND_GHOST.md §2.18追補「隙コマンド」) ----
  // 自分のカウンターが成立した時刻(ms・Date.now基準)。プレイヤーの player.lastCounterSuccessTime と
  // 同じ意味で、成立直後の追撃窓(afterCounter文脈)の錨点になる。打刻は applyGhostCounterEffect(1箇所)。
  ghostLastCounterAt?: number;
  // いま従っている隙の文脈と、その窓で引いたモード(型はghostDriver/punishWindowと同形。
  // このファイルはutilsをimportしない=循環回避でフラットに持つ=ghostMoveRoll*と同じ流儀)。
  ghostPunishContext?: 'stun' | 'recover' | 'afterCounter';
  ghostPunishMode?: 'rush' | 'shoot';
  // ---- GHOST-SUBS-FINAL(v0.25.2563・§2.11追補「状態は主語ごと」): 構造ズレ組サブの自前状態 ----
  // どれも**プレイヤーが持っているのと同じ型**(store側のフィールドと1対1)。ゴースト専用の別モデルは作らない。
  ghostMolotovCycle?: MolotovCycleState | null; // 火炎瓶の投下サイクル(store.molotovCycle と同型)
  ghostFirstAidKit?: FirstAidKitState;          // 救急鞄の在庫(store.firstAidKitState と同型・投げた鞄の爆発で補充)
  ghostSupportSniperCdMs?: number;              // 援護射撃の専用タイマー(store.supportSniperCdMs と同型・移動中のみ進む)
  actorCounterMasterBuffUntil?: number;         // カウンターマスター覚醒(Lv3)の+30%の締め切り(gameTime)。守護霊自身のカウンター成立で付く(player.counterMasterBuffUntil と同じ意味・utils/actorCounterMaster)
  ghostCounterMasterBlowAt?: number;            // カウンターマスターの吹き飛ばしを最後に出した gameTime(同じフレームに何度成立しても1回=プレイヤーと同じ)
  /** 被弾・吹き飛ばしの押しの持続(ms・減衰の割り算)。未設定=PLAYER_KNOCKBACK_MS(Player.knockbackMs と同じ意味)。 */
  knockbackMs?: number;
  /** ★燕返しの受付(プレイヤーの GameState.tsubameWindow と同じ型・守護霊自身の一閃が当たった時に開く)。 */
  ghostTsubameWindow?: import('../utils/katanaTsubame').TsubameWindow | null;
  /** ★ハンティングの溜め(プレイヤーの huntingChargeStartedAt / huntingCharged / huntingSequence… と同じ意味・守護霊自身の動きで溜まる)。 */
  actorHuntingChargeStartedAt?: number;
  actorHuntingCharged?: boolean;
  actorHuntingSequence?: 'whip' | 'katana';
  actorHuntingSeqUntil?: number;
  actorHuntingSeqIssen?: boolean;
  ghostHomingLocks?: string[];                  // ホーミングのロック(store.homingLocks と同型)
  ghostHomingHoldStartAt?: number;              // ホーミングを「押し始めた」時刻(ms・Date.now基準)。undefined=押していない
  ghostHomingNextLockAt?: number;               // 次のロック付与時刻(gameTime基準・プレイヤーの nextHomingLockRef と同型)
  ghostQuickMagCritUntil?: number;              // 自分のマガジンを回収して得たクリ窓(gameTime基準・player.quickMagCritUntil と同型)
  // 直近tickで実際に動いていたか(player.isMoving と同じ意味=速度が最大速の15%超)。
  // 「移動中のみ」で動く火炎瓶/援護射撃の主語判定に使う。
  ghostIsMoving?: boolean;
  // ---- research/AI_HUMANIZE.md B3(§4マイクロリズムの写し。ghostDriver.GhostSelf/GhostDecisionと同形) ----
  ghostMicroDrawIndex?: number;
  ghostMicroIdleUntil?: number;
  ghostMicroMeleeCooldownMs?: number;
  ghostMicroDrawnDist?: number;
  ghostMicroDrawnDistSig?: string;
  ghostMicroOrbitRedrawAt?: number;
  ghostMicroHitReactMode?: 0 | 1 | 2;
  ghostMicroHitReactUntil?: number;
  ghostMicroHitReactAnchor?: number;
  ghostMicroPunishDelayUntil?: number;
  ghostMicroDecisionMode?: 'approach' | 'retreat' | 'orbit-base' | 'orbit-tank' | 'orbit-idle';
  ghostMicroDecisionUntil?: number;
  // research/AI_HUMANIZE.md B2(§2守護霊再生)。位置取り目標キャッシュ+振り解決の凍結状態
  // (ghostDriver.GhostSelfの同名フィールドと同じ意味。次tickへ持ち越す)。
  ghostMicroHabitTargetX?: number;
  ghostMicroHabitTargetY?: number;
  ghostMicroHabitTFrozen?: number;
  ghostMicroHabitSwingAt?: number;
  ghostMicroHabitResolved?: boolean;
  ghostMicroHabitSeqCounts?: Record<string, number>;
  ghostMicroHabitArmKey?: string;
  /** research/LUNGE_DODGE.md: 守護霊の踏み込み回避の持ち越し(選んだコマの向き・既定の抜けを使った予告)。 */
  ghostMicroHabitSwingLg?: 0 | 1 | 2 | 3;
  ghostMicroEscapeArmKey?: string;
  ghostMicroHabitEscaped?: boolean;
}

export type DifficultyRank = 'normal' | 'strong' | 'elite' | 'danger';

// 色付き個体の色(影の色)。青<紫<赤 の順に強い。距離が離れると確率で付与。
export type EnemyColorTier = 'blue' | 'purple' | 'red';

export type EnemyType =
  | 'bat'        // ubiquitous low-HP swarmer
  | 'skeleton'   // standard melee chaser
  | 'zombie'     // slow tank
  | 'plant'     // near-stationary ranged seed-spitter
  | 'ghost'     // 変異体(抱卵型): プレイヤーの周囲を周回し1秒ごとに緑卵(mine)を設置する。internal idは'ghost'据え置き
  | 'werewolf'  // mid-game fast bruiser
  | 'pumpkin'   // elite (wave events)
  // PACING_PUZZLE.md §9(社長指示 2026-08-20): 削岩型(driller)= 槍持ちカイト型。ステージ4以降、
  // 台本的にパンプキンと「同格」(同一枠を分け合う=isPumpkinTier)。一定距離を保ちドリルの突きを
  // 放ち、近接を食らうと離脱する。isBossType等の特別扱いはisPumpkinTier経由でpumpkinと共有する。
  | 'driller'
  // PACING_PUZZLE.md §14(社長指示2026-08-28): 伐採人(logger)= 降格死神。仕様は driller の写し+
  // 差分4点(絵=死神の立ち絵+チェーンソー武器/攻撃=横方向の薙ぎ払い/間合いが少し近い/予告が少し長め)。
  // ステージ3以降、台本的にpumpkin/driller と「同格」(isPumpkinTier経由で特別扱いを共有)。
  | 'logger'
  | 'giantbat'  // mini-boss every ~10 minutes
  // PACING_PUZZLE.md §14-4(社長指示2026-08-28「新たな死神」v1): 深奥リスク/時間抽選で完全出現する
  // 終端個体。出現システム(risk/時間抽選/撃破escalation)は§5.21由来のまま。挙動は§14-4-2で刷新
  // (プレイヤーの素の実効速度で直進+70px旋回・技=使者・被弾KBなし・体勢値あり)。
  | 'reaper'
  // PACING_PUZZLE.md §14-4-3(使者/hangedman): 死神本体が詠唱する技「使者」で画面外から囲み召喚される
  // 耐久武器。isReaperFamilyには含めない(死神本体とは別述語で除外リストを持つ・enemyUtils.ts参照)。
  | 'hangedman'
  | 'lich'      // ステージ4の新型。ゴーストの1.2倍速でプレイヤーの周囲を旋回しながら詰める
  | 'lab-zombie-1' // 研究所Lv1(通常・男女)
  | 'lab-zombie-2' // 研究所Lv2(変異・男女)
  | 'lab-zombie-3' // 研究所Lv3(巨体・パンプキン相当)
  | 'mimir'      // 裏ボス(ステージ1): 巨大な眼+ゾンビの群体「ミーミル」
  | 'jormungand' // 裏ボス(ステージ3): 巨蛇「ヨルムンガルド」。仕様は mimir と共通
  | 'skadi'      // 裏ボス(ステージ4): 氷の死王「スカジ」。仕様は他の裏ボスと共通
  | 'thor'       // 裏ボス(ステージ5): 鬼刀の武人「トール」。仕様は他の裏ボスと共通(社長提供素材)
  | 'miguel'     // ゲート2ボス(天使名ボス1体目): 大天使ミカエル「ミゲル」。仕様=他の裏ボスと共通だが
                 // stageのhiddenBoss設定ではなくゲート2(useGameLoop.ts)からfromEventでスポーンされる
  | 'jibril'     // ゲート2ボス(天使名ボス2体目・ステージ3): 「ジブリル」。仕様=ミゲルと共通(コントローラ/描画/ステータスを流用・武器=ランタン)
  | 'rafi'       // ゲート2ボス(天使名ボス3体目・ステージ4): 「ラフィ」。仕様=ミゲルと共通(コントローラ/描画/ステータスを流用・武器=骨刃)
  // PACING_PUZZLE.md §6.28-0★/§6.28-17〜20(バッチM52・ロットL1=配線のみ。台本はL2/L3が実装):
  | 'uri'        // ゲート2ボス(天使名ボス4体目・ステージ5): 「ウリ」。武器=血濡れの大剣(uri-sword)
  | 'suriel'     // ゲート2ボス(天使名ボス5体目・ステージ6): 「スリィエル」。武器=金の環・単眼(suriel-ring)
  | 'acrasiel'   // ゲート2ボス(天使名ボス6体目・EX): 「アクラシエル」。武器=紫の結晶の槍(acrasiel-spear)。脚が無く移動しない(speed:0)
  | 'idol'       // stage-2 隠しボス(反対方面最奥): オープニングでアイドルを撃ち殺した人物。武器絵は無し(本体絵にハンドガンを描き込み済み)
  | 'hunter'     // ハンター変異体: 3分以降・優勢時に出現。索敵→発見→拠点まで追跡→撤退する徘徊ストーカー(専用イベント制御)
  | 'screamer'   // 変異体(叫喚型): 5分以降・同時1体。距離を保ち、溜め→叫喚で画面内の通常敵を一時強化(優先処理対象)
  // PACING_PUZZLE.md §6.38(賞金首「BOUNTY」・B1): 倒す必要のない小ボスイベント。ランダムで1体出現し、
  // 交戦しない限り追ってこない・逃げれば見逃せる。texture名=type規約(getTexture(e.type))。
  | 'bounty-ranged'  // バス停(変異): 遠距離(砲手)。バス停と同化
  | 'bounty-melee'   // 馬乗り(変異): 近接(決闘者)。触手下半身+潜水兜の機械体
  | 'bounty-balance' // 鋏(変異): バランス(教官)。膝立ち+巨大な錨(のち鋏に差し替え検討)
  | 'bounty-maiko'   // 舞妓(変異): イレギュラー種。4本腕+手毬(オービット武器)
  // research/GHOST_BOSS.md(守護霊ボス「幻影」): ボスモードの実験枠「決闘」。守護霊の最強データ
  // (fixedGuardians の score 最上位=鴉)をボス側の実体として立て、プレイヤーと戦わせる。
  // ★型名は `ghost-*` にしない: 既存コードの "ghost boss"(GHOST_BOSS_HP_MULT 等)は
  //   **守護霊が戦う相手**を指すため逆義衝突する。状態接頭辞は `gp-`。
  | 'guardian-phantom'
  // PACING_PUZZLE.md §10(社長指示 2026-08-20): EXボス「フィル(変異体)」。テーマは大天使の融合体。
  // 内部型ID=`phillboss`(`'phill'`はPHILL銃/PHILLガンの語で既使用のため衝突回避・§10-12#5)。
  // stage-ex1の最奥ボス。★v0.25.3721訂正(検収監査#3): バッチ2で isGate2AngelBoss に**編入済み**
  // (angelBossTickの7人目としてtickされる根拠)。関所ボスではないが器はゲート2天使と共通。
  | 'phillboss'
  // research/MUTANT_HERO.md: 英雄(変異)。中立の騎馬ボス(プレイヤーも敵も、近い方を斬る)。
  | 'mutant-hero'
  // research/LIBERTY_HORDE.md: 解放軍群(変異)の旗手。叫んで周りの敵を強化する(自分は攻撃しない)。後ろにバット男5体。
  | 'mutant-liberty'
  // research/ASTRONAUT_HORDE.md: 宇宙飛行群(変異)。浮いて彷徨い、着地してから物を投げる(ボス級・1体)。
  | 'mutant-astro'
  // research/WRAITH_MUTANT.md: 亡霊(変異体)。浮いて彷徨い、見つけた相手の周りを回る。撃つとたまに反対側へワープ。叫び(紫=弾けない)(ボス級・1体)。
  | 'mutant-wraith'
  // research/LAKE_LORD.md: 湖の主(ステージ4の湖のレアボス・ボス級・1体)。ふだんは潜って触手だけを水面に出し、たまに浮上する。
  | 'lake-lord'
  // research/LAB_CRAWLER.md §4(第2版): ステージ2の変異塊の**代理**。攻撃を受ける窓口だけ(描かない・動かない・落とさない)。
  // 本体は store の labCrawler(world/labCrawler.ts)。代理の作り方と同期は utils/labCrawlerProxy.ts / labCrawlerTick.ts。
  | 'lab-crawler'
  // 変異体対策室の「練習」枠だけに立つ案山子(社長指示2026-11-19「雑魚扱いで、HPは無限で何もしないサンドバック」)。
  // 区分=雑魚。体力は減らない・動かない・攻撃しない(utils/scarecrow.ts)。対策室の外では湧かない。
  | 'scarecrow';

// Weapon types
export interface Weapon {
  id: string;
  name: string;
  type: WeaponType;
  damage: number;
  cooldown: number;
  lastFired: number;
  // 手動射撃(レールガンの狙いサークル一発)の最終発射時刻。オートの lastFired とは**別の時計**
  // (社長指示2026-09-13「オートと手動のCDは分けて」)。残弾(magazine)は共有のまま。未使用の銃では undefined。
  manualLastFired?: number;
  level: number;
  projectileSpeed?: number;
  projectileSize?: number;
  area?: number;
  duration?: number;
  passthrough?: boolean;
  count?: number;
  // Magazine state (guns only; undefined for melee). `magazine` is the rounds
  // currently loaded, `magSize` the base capacity, `reloadMs` the base reload
  // time. Firing drains `magazine`; reloads refill it from the reserve pool.
  magazine?: number;
  magSize?: number;
  reloadMs?: number;
  // RE-style classification. Guns belong to a category that shares an ammo
  // pool; tier (1-3) controls power within the category. Melee weapons set
  // isMelee and don't consume ammo (they're triggered by the counter).
  category?: WeaponCategory;
  tier?: number;
  isMelee?: boolean;
  ammoType?: AmmoType;
  // Fixed/base crit chance for this weapon. Guns add the player's level-up
  // crit bonus at fire time; melee weapons use this directly.
  critChance?: number;
  // Enemies a fired round passes through (piercing guns). Undefined = none /
  // unlimited depending on `passthrough`.
  pierce?: number;
  // Catalog key (e.g. 'handgun-t1') so drops/crates can re-create the weapon.
  key?: string;
  // UNIQUE_WEAPONS.md §13-1(監査C-2): ユニーク武器の新規フィールド3つ。既定(undefined)は
  // 全て「無改変」(rangeOverride無し=カテゴリ既定射程/ knockbackMult・postureMult無し=無効果)。
  rangeOverride?: number; // そのカテゴリの既定射程(RANGE_BY_CATEGORY)を無視する自動射撃射程(px)。
  knockbackMult?: number; // 弾命中時のノックバック倍率(knockbackEnemyのmultiplier引数へ)。
  postureMult?: number;   // 弾命中時の体勢削り倍率(既存のpostureMult経路=弾幕の王と同じ運び方)。
  // UNIQUE_WEAPONS.md §16-3前提工事(監査C-4): 散り角(rad)を「武器(+状態)→rad」で受ける口。
  // 未指定は従来どおりSHOTGUN_SPREAD_CONE_RAD_BY_TIER(Tier別既定)。状態で散り角が動く武器
  // (バッチB以降)は、発射直前にこの値を書き換えてからcomputeShotDirectionsへ渡す。
  spreadRadOverride?: number;
  // UNIQUE_WEAPONS.md §17-3(監査A-3): 無限弾(クロスボウ)。trueの間、リロード関連の純関数群は
  // リザーブを`Infinity`として扱う。ただし実フィールド(player.ammoHandgun等)へは絶対に書き戻さない
  // (書き戻すとHUD/商人/弾拾いが壊れる)。
  infiniteAmmo?: true;
  // UNIQUE_WEAPONS.md §16-2(デュアルレンジピストル): 対象までの距離で近/遠の数値セットを
  // 入れ替える武器が持ち越す現在モード(ヒステリシス判定=src/utils/dualRangeGun.ts)。
  // 未指定(undefined)は'far'扱い(§16-2実装)。
  dualRangeMode?: 'near' | 'far';
  // UNIQUE_WEAPONS.md §16-2(バッチB・収束型ショットガン): 命中した射撃ごとに散り角が1段階狭まる
  // (src/utils/focusSpread.ts)。現在の散り角(rad)と直近の命中gameTime。両方undefinedは
  // 「初期値(1.30rad)扱い」と同義(resolveFocusSpreadRadが解決する)。
  focusSpreadRad?: number;
  focusSpreadLastHitAt?: number;
  // ★狭まりは1トリガー1回(focusSpread.ts)。同じトリガーの弾の createdAt を覚えておく。
  focusSpreadLastTriggerAt?: number;
  // UNIQUE_WEAPONS.md §16-2/§17-7(バッチB・切替式ショットガン): リロード(装填)を境に
  // 散弾⇔スラッグが反転する現在モード(src/utils/cycleShotgun.ts)。未指定は'shot'扱い。
  cycleMode?: 'shot' | 'slug';
  // UNIQUE_WEAPONS.md §16-2/§19-1(バッチC-1・アイレーザー rifle-t3-eyelaser限定): 溜め→照射→
  // (標準のstartReload/tickReloadへ合流)の状態機械。時計はgameTime(charging/firing中のみ意味を持つ。
  // 標準リロード自体はDate.now基準=既存武器と同じ経路を再利用)。未指定=アイドル(次に射程内へ入ったら
  // 溜め開始)。src/utils/eyeLaserGun.ts が定数/サイクル式、useGameLoop.ts が状態機械本体。
  eyeLaserPhase?: 'charging' | 'firing';
  eyeLaserPhaseAt?: number;      // gameTime。現在フェーズの開始時刻
  eyeLaserTargetId?: string;     // 'firing'中のみ有効。対象が死んだら再ターゲットせずその場で終了(社長裁定2026-09-06)
  eyeLaserPulseDamage?: number;  // 'firing'開始時に確定した1パルスダメージ(gunShotBaseDamage基準)
  /** ★武器の技「凝視」(research/WEAPON_TECHNIQUES.md §2): この照射は太さ・届く距離が技の倍率(威力は eyeLaserPulseDamage に掛け済み)。照射が終わったら消す。 */
  eyeLaserGaze?: boolean;
  /** 凝視へ照射の途中から切り替えた gameTime(= その凝視の eyeLaserPhaseAt と同じ値)。描画は光線を消さず太らせる。照射が終わったら消す。 */
  eyeLaserGazeSwitchAt?: number;
  // ★検収監査A-3是正: 'firing'中の現在の射線(毎tick追尾で更新)は player.weapons から
  // gameStore.eyeLaserBeam(専用フィールド)へ移した——ここに書くとGameHUD等の
  // `s.player.weapons` 購読者が60回/秒再描画される(CLAUDE.md「React re-render discipline」)。
  // ★検収監査A-5是正: 照射が終わった(firing→undefinedへ落ちた)gameTime。金環と同じ統一型の
  // フェード(pixiSceneのweaponSpawnEase・180〜260msレンジ)で畳むための起点。undefined=
  // まだ一度も照射していない/フェードが完了して不要。
  eyeLaserEndedAt?: number;
  // UNIQUE_WEAPONS.md §16-2(バッチC-1・火炎放射器 shotgun-t3-flamer限定): 前方の扇に持続判定。
  // 弾を撃たないので「1トリガー」の概念が無く、装備中に射程内で毎100msダメージ+弾1消費し続ける
  // (標準のmagazine/reloadingWeaponIdへそのまま乗る=満タン→0で自動的にstartReloadへ合流)。
  flamerNextPulseAt?: number;
  // ★検収監査A-3是正: 直近パルスの照射方向(単位ベクトル)は player.weapons から
  // gameStore.flamerCone へ移した(理由は上のeyeLaserBeamと同じ)。
  // ★検収監査A-5是正: 現在の噴射(連続パルス列)が始まった gameTime。パルスが途切れていた
  // (=新しい噴射)時だけ更新する。pixiSceneがここからの経過でα/長さを立ち上げる
  // (flamerNextPulseAtからの経過=最終パルスからの経過で減衰させる)。
  flamerSprayStartAt?: number;
  // UNIQUE_WEAPONS.md §17-6(検収監査A-2の是正): 弾を撃たない武器(アイレーザー/火炎放射器)の印。
  // 守護霊(buildGhostGunShots入口・gunRangePx)・幻影(phantomTick.ts)・ボット(playtestDriver.ts)・
  // プレイヤー自身のオート射撃(useGameLoop.ts)の**全経路がこの1つのフラグだけを見る**
  // (キー直書きの散らばりを1箇所へ集約)。未設定(既定undefined)=従来どおり弾を撃つ武器。
  nonProjectile?: true;
  // research/NEW_GUNS.md §3/§4(衛星弾・スキャンセンサー): 弾倉も予備弾も持たない銃の印。
  // 「弾切れ」とみなさない(拾った時の持ち替え・弾切れの自動持ち替え・ストライカーの弾切れ×1.5の対象外)。
  // ほかの銃が全部弾切れになった時は、この印の銃へ自動で持ち替える(autoSwitchIfDry)。
  noAmmo?: true;
  // UNIQUE_WEAPONS.md §16-2/§17-5(バッチC-2・ガンブレード handgun-t3-gunblade限定): 至近(≤90px)
  // かどうかで通常銃/近接系の強攻撃を切り替える現在モード(dualRangeMode/cycleModeと同じ作法=
  // src/utils/gunbladeMelee.ts)。未指定(undefined)は'ranged'(通常銃)扱い。撃つ瞬間(射程ゲートを
  // 通った後)に距離で確定し、次の cooldown ゲートにも持ち越す(§17-8 C-1のヒステリシス判定と同じ置き場所)。
  gunbladeMeleeMode?: boolean;
}

// Gun families. Each shares an ammo pool with the matching AmmoType.
// 'glauncher' = 武器庫からのみ排出されるグレネード系銃器(社長指示v0.25.3290・第4枠)。
// 弾薬は★v0.25.4000で独立プール化(社長指示2026-08-28「グレランは弾を分けて」。
// 旧v3290の「ライフル弾共用」裁定は事実として記す=AMMO_FIELDがammoGlauncherへマップ)。
export type WeaponCategory = 'handgun' | 'shotgun' | 'rifle' | 'phill' | 'glauncher';
export type AmmoType = WeaponCategory;

// Projectile/weapon kinds. Guns use their category as the projectile type;
// melee weapons never spawn projectiles (handled by the counter). enemy_bolt
// is the hostile seed/bolt enemies spit.
export type WeaponType = WeaponCategory | 'knife' | 'hatchet' | 'machete' | 'tactical-knife' | 'anti-mutant-knife' | 'enemy_bolt' | 'grenade' | 'trap' | 'decoy' | 'shield' | 'turret' | 'fire-knife-projectile' | 'drone-boomerang-projectile' | 'phill-bullet' | 'homing-missile' | 'skateboard';
export type SubWeaponKey = 'heavy-grenade' | 'marksman-trap' | 'striker-quick-mag' | 'striker-hunting' | 'dog' | 'katana' | 'murasame' | 'decoy' | 'shield' | 'whip' | 'alchemy' | 'turret' | 'shijin' | 'fire-knife' | 'drone-boomerang' | 'wire-anchor' | 'sage-stone' | 'homing' | 'shadow-clone' | 'molotov' | 'first-aid-kit' | 'sensor-mine' | 'support-sniper' | 'flare-gun' | 'junk-weapon' | 'gold-ring' | 'arrow-rain' | 'brawler';

// 分身(サブウェポン)の生成インスタンス。生成位置に固定、外見はプレイヤーと同じ(白黒)。
// その場で一定時間(5秒間・1秒ごと)自動で近接攻撃を繰り返し、時間切れ or 完全に画面外で消滅。最大1体。
export interface ShadowCloneState {
  x: number;       // 生成時のプレイヤー当たり判定 左上X(固定)
  y: number;       // 同上 Y(固定)
  width: number;   // プレイヤーと同じ当たり判定サイズ(描画/画面外判定に使用)
  height: number;
  facingLeft: boolean;            // スプライト左右反転(生成時のプレイヤー向き)
  characterClass: CharacterClass; // 立ち絵テクスチャ選択(プレイヤーと同一)
  spawnedAt: number;              // gameTime(ms)。寿命(5秒)の起点
  attacksDone: number;            // これまでに行った自動近接攻撃の回数
  nextAttackAt: number;           // 次の自動攻撃を行う gameTime(ms)
  swingAt?: number;               // 直近の近接スイング演出の起点(Date.now)。本体と同じ斬撃モーション描画に使う。
}

// スキル「救難信号」(rescue-signal)の援護アライ。プレイヤーの近接ヒットで一定確率で発生する
// 一過性エフェクト: 背後から飛来 → 対象へ必中1撃(ダメージ適用はgameStore.tickRescueAlliesが
// 着弾フレームで行う) → 背後へ飛び去って消滅。当たり判定・パス探索は持たない演出専用の状態
// (world/collisionには一切触れない=CLAUDE.mdの「PixiJSは描画のみ」原則どおり、pixiScene側は
// この配列を読んで位置を補間するだけ)。
export interface RescueAlly {
  id: string;
  klass: CharacterClass;   // 見た目(プレイヤーと別クラス)。既存のクラス→立ち絵テクスチャ対応を流用して描画
  fromX: number;           // 出現地点(プレイヤーの背後)の足元X
  fromY: number;
  targetX: number;         // 発生時点の対象の中心X(固定=着地後は敵を追わない・社長指示v0.25.1615)
  targetY: number;         // 発生時点の対象の中心Y(固定)
  targetFootY: number;     // 発生時点の対象の足元Y(固定)。着地=これより少し手前(前面)に取る
  targetEnemyId: string;   // ダメージ適用先。着弾時に生存していなければ何もしない(スキップ)
  damage: number;          // 発生時点のプレイヤー近接ダメージそのまま(倍率1・crit/コンボ/装備アウトゴーイング倍率なし)
  spawnedAt: number;       // gameTime(ms)。フェーズ(飛来→打撃→離脱)の起点
  struck: boolean;         // 着弾ダメージを適用済みか(tickRescueAlliesが二重適用を防ぐためのフラグ)
  /** 守護霊が呼んだ援軍の熟練度の倍率(呼んだ時点の守護霊の `loadout`)。あれば貯めない(`none`)。本人の援軍は省く。 */
  masteryMult?: number;
}

// 救急鞄(first-aid-kit)サブウェポンの空鞄投擲。中身を払い出し切った後、鞄本体をプレイヤーから
// 対象の敵へ飛ばす一過性エンティティ(RescueAllyと同じ構造の使い切りパターン)。当たり判定は持たず、
// 飛行完了(THROWN_BAG_FLIGHT_MS経過)の瞬間にダメージ/ノックバック/FXを1回だけ適用する
// (適用/寿命はgameStore.tickThrownBagsが処理、描画はpixiScene側がこの配列を直読みして位置を補間するだけ)。
export interface ThrownBag {
  id: string;
  fromX: number;           // 投げ始め=プレイヤー足元
  fromY: number;
  targetX: number;         // 発生時点の対象の足元X(対象が消えた後のフォールバック位置)
  targetY: number;
  targetEnemyId: string;   // ダメージ適用先。着弾時に生存していなければ何もしない(スキップ)
  damage: number;          // FIRST_AID_KIT_THROW_DAMAGE そのまま
  spawnedAt: number;       // gameTime(ms)。飛行の起点
  struck: boolean;         // 着弾ダメージを適用済みか(tickThrownBagsが二重適用を防ぐためのフラグ)
  /** 守護霊が投げた鞄の熟練度の倍率(投げた時点の守護霊の `first-aid-kit`)。あれば貯めない(`none`)。本人の鞄は省く。 */
  masteryMult?: number;
  /** 投げた守護霊の id。爆発時の補充先(省略=プレイヤーの鞄=store.firstAidKitState)。 */
  ownerGhostId?: string;
}

// 火炎瓶(molotov)サブウェポンが足元に設置する地面の火だまり。MOLOTOV_FIRE_LIFETIME_MS(3秒)で消滅。
// 生成/寿命切れ/敵への接触ダメージは gameStore.ts(spawnGroundFire/tickGroundFires)が処理する
// シミュレーション側の状態で、pixiScene.ts はこの配列を読むだけ(松明の炎の見た目を流用して描画)。
export interface GroundFire {
  id: string;
  x: number;
  y: number;
  createdAt: number; // gameTime(ms)。この時刻からの経過で寿命判定する。
  // GHOST-SUBS-FINAL(v0.25.2563): 置いた主語(守護霊のsummon.id)。undefined=プレイヤー。
  // 世界に置かれる物の配列は1本のまま(センサー地雷と同じ流儀)で、ダメージ倍率の評価だけ主語ごとに行う。
  ownerGhostId?: string;
  /** 熟練度(research/MASTERY.md v2.1 A-8): 火の床の燃焼の出どころ(火炎瓶=`molotov`・延焼弾=`loadout`・守護霊=`none`)。未指定=`none`。 */
  masteryKey?: MasteryKey;
  /** 守護霊が置いた火の熟練度の倍率(置いた時点の守護霊の記録の値)。本人の火は省く。 */
  masteryMult?: number;
  // SKILL_BUILD_REDESIGN.md §28(B7): 延焼弾(incendiary-round)Lv2/3の炎床は「小・モロトフ資産流用」
  // (§16-5)なので、molotovの火と**同じ配列/同じ描画/同じ寿命・DoT定数**に相乗りする。
  // 未指定=モロトフの半径(MOLOTOV_FIRE_RADIUS)のまま。指定時(Lv3の「炎床(大)」)だけ個体ごとに
  // 半径を上書きする(判定=絵は分類①なので、pixiScene側もradiusに比例して見た目を追従させる)。
  radius?: number;
  /**
   * 火炎瓶の延焼の広がり切った半径(research/MOLOTOV_SPREAD.md・置いた時点のレベルで確定)。
   * 指定時は当たり半径が `molotovSpreadRadiusAt` に従って広がる/縮む(radiusより優先)。未指定=広がらない(延焼弾の炎床など)。
   */
  spreadRadius?: number;
}

// SKILL_BUILD_REDESIGN.md §28(B7): 血の履帯(blood-treads)が移動軌跡に残す棘。groundFire(molotov)と
// 同じ「set()で置く→毎フレームtickで寿命切れ回収+DoT」の流儀(1本の配列・判定を持つ床=分類①)。
// プレイヤー専用(molotovの「本人固定」と同じ扱い。守護霊対応は★未決)。
export interface BloodSpike {
  id: string;
  x: number;
  y: number;
  createdAt: number; // gameTime(ms)
}

// SKILL_BUILD_REDESIGN.md §28(B7): グラビティショット(gravity-shot)のキル時爆縮。中心固定の
// 「引き寄せ点」で、alchemyのレア吸引(summonUtils.ts)と同じknockbackVx/Vyベースの吸引を
// GRAVITY_SHOT_PULL_MS(0.4s)だけ適用する(判定なし=絵は分類②で派手に。CLAUDE.md負荷ルール=
// event-onlyの短命オブジェクトなので無料に近い)。
export interface GravityWell {
  id: string;
  x: number;
  y: number;
  radius: number;
  createdAt: number; // gameTime(ms)
  // 社長指示v0.25.3300 グラビティショット覚醒(Lv3): 2倍の長さで引き寄せ続ける。
  // 未指定=従来のGRAVITY_SHOT_PULL_MS(0.4s)。tick/描画の両方がこれを読む。
  durationMs?: number;
}

// ジブリルのランタン攻撃が足元に落とす紫の単発火(社長指示v0.25.1664)。groundFire(molotov)と違い
// 「プレイヤーに」当たるボスのハザード。0.7秒の赤い予告フェードイン→有効化→2秒で消滅。プレイヤーに触れると
// 30固定ダメージを与えてその火は即消える(単発)。判定/寿命は useGameLoop(tick)、描画は pixiScene が直読み。
/** ウリの炎の床がどの技から置かれたか(ring=炎輪 / sweep=HP50%以下の大薙ぎ)。 */
export type UriFlameSrc = 'ring' | 'sweep';
/**
 * ウリの炎の床1つ(utils/uriFireRing.ts)。時刻はすべて gameTime。
 * placedAt〜igniteAt=紫の流星の予告(判定なし) / igniteAt〜fadeAt=燃えている(判定あり) / fadeAt〜goneAt=消えていく(判定なし)。
 */
export interface UriFlame {
  x: number; y: number; r: number;
  placedAt: number; igniteAt: number; fadeAt: number; goneAt: number;
  src: UriFlameSrc;
  /** 置いたウリ(id)と、その時のダメージ(倒れた後も同じ量で燃える)。 */
  ownerId: string;
  damage: number;
  /** 炎輪の炎だけ: 輪の中心(帯の内外の線を引く中心)。 */
  ringCx?: number; ringCy?: number;
  /** 炎輪の最後(輪を閉じる)炎。燃え上がった瞬間に輪全体が一度明るくなる。 */
  closer?: true;
  /** 上限で消された、一度も燃えていない炎=予告ごと静かに消える(消える炎としては描かない)。 */
  quiet?: true;
  /** 燃え上がりの火の粉を出し済み(1回だけ出すための印)。 */
  lit?: true;
}

export interface BossFire {
  id: string;
  x: number;
  y: number;
  spawnAt: number;    // 生成 gameTime(ms)。ここから activateAt までが赤い予告。
  activateAt: number; // spawnAt + 予告(0.7s)。これ以降ダメージ有効(紫の火)。
  expireAt: number;   // activateAt + 火寿命(2s)。これで消滅。
}

// PACING_PUZZLE.md §6.28-19(バッチM63): アクラシエルの結晶の槍(設置)。射出直後に地面へ刺さって
// 残り(非ダメージ)、fireAt(=生成+2秒)で一度だけ円形AoEに起爆して消える(スカジ氷/ジブリル火とは別の
// 「一撃だけの遅延起爆」形=ジャイアント踏み鳴らしと同型)。判定/寿命は angelBossTick.ts(tickAcrasielSpears)、
// 描画は pixiScene が直読み。skadiIceMarkers等の既存配管は流用せず専用配列にする(§6.28-13#12「共有定数を
// 書き換えない・専用定数を新設」の精神を配列にも適用=スカジの挙動に一切触れないため)。
export interface AcrasielSpear {
  originX?: number;
  originY?: number;
  id: string;
  x: number;
  y: number;
  angle: number;    // 射出方向(見た目=槍の向き)
  bornAt: number;   // 設置 gameTime(ms)
  fireAt: number;   // 起爆 gameTime(ms)
  damage: number;   // 起爆ダメージ(=生成時のenemy.damageを保持。ボス撃破後もハザードは独立して起爆する)
  enemyId: string;
}

// 制圧イベントの拠点。4か所固定(東西南北)。captured時はHPを持ち、敵の攻撃/時間で減り、プレイヤー在内/安全地帯で回復。
export interface BaseSite {
  id: string;
  x: number;
  y: number;
  status: 'open' | 'captured';
  hp: number;                  // 0..SUPP_HP_MAX(captured時のみ意味を持つ)
  dwellMs: number;             // 制圧サークル内の滞在(open→captureの計測)
  attackerId: string | null;   // 画面内の攻撃者(敵)id。null=不在
  attackerRespawnAt: number;   // 次に攻撃者を湧かせる gameTime(撃破後30s)
  soldierFireAt: number;       // 次に軍人が攻撃者へ射撃する gameTime
  soldierIndex: number;        // 制圧順で割り当てる軍人名簿index(-1=未割当)。どの拠点でも1人目=エドガー。
  soldiers: { x: number; y: number; hx: number; hy: number }[]; // 軍人の現在位置 + 待機(home=サークル端寄り)位置
  /** ステージ1の1周目(STAGE1_FIRST_LOOP.md §7.6 C): 西以外の拠点。データ(ハンターの判定)は残し、印・サークル・行き先には出さない。 */
  loop1Hidden?: boolean;
}

// 護衛軍人NPC(社長指示): スタート時にプレイヤーと同時に4人配置。HPなし。担当拠点(東西南北)へ前進し、
// 近くに敵が居れば停止して射撃、拠点サークルに10秒留まると解放(制圧)。プレイヤーの画面外では索敵・射撃なしで1/5の速さで自動進行(社長指示2026-10-07・旧: 前進停止)。
/**
 * ステージ4: 隊を離れたジュン(research/JUN_ESCORT.md §1)。離脱した瞬間に escorts から外れ、ここへ移る
 * (=戦わない・狙われない・倒れない・台詞も出ない)。判定は utils/junEscort.ts、描画は読むだけ。
 * phase: leaving=城へ歩いている / waiting=城の位置で立っている / collapsing=アテンションの中で倒れていく /
 *        vanishing=変身(城ボスが現れた)で体が消えていく。
 */
export interface JunDeparture {
  phase: 'leaving' | 'waiting' | 'collapsing' | 'vanishing';
  /** 足元(EscortSoldier と同じ=足元アンカー)。 */
  x: number;
  y: number;
  face: number;
  /** 今の歩きの速さ(px/s・慣性)。 */
  speed: number;
  /** 歩いて行く先=城ボスがいつも出る場所の足元。 */
  targetX: number;
  targetY: number;
  /** 離脱した gameTime。 */
  startedAt: number;
  /** 歩き出す gameTime(一言の後、その場で一拍止まってから向きを変えて歩き出す)。未設定=一言が出るのを待っている。 */
  walkAt?: number;
  /** 城ボスの足元が画面に映っていたので、画面外の点へ一度置き直した(そこから歩いて入って来る)。 */
  relocated?: boolean;
  /** 倒れるアテンションを始めた実時間(Date.now)。時間停止の中で進むので実時間で測る。 */
  collapseStartReal?: number;
  /** 地面に着いた瞬間の砂埃を出し済みか。 */
  landedFx?: boolean;
  /** 変異の場面の通信で出し済みの段(utils/junEscort junSceneLineAt の 0..1・段ごとに1回)。 */
  sceneLine?: 0 | 1;
  /** 変身した実時間(Date.now)。 */
  vanishStartReal?: number;
}

export interface EscortSoldier {
  id: string;
  baseId: string;      // 担当拠点(base-0..3)
  x: number;
  y: number;
  face: number;        // 向き(描画用。1=右/-1=左)
  /** 最後に振り向いた時刻(gameTime)。向きのヒステリシス(utils/escortFace)用。 */
  faceFlipAt?: number;
  soldierIndex: number; // 名簿index(コールアウト/見た目)
  fireAt: number;      // 次の射撃 gameTime
  dwellMs: number;     // 担当拠点サークル内の滞在(10sで解放)
  wasSurrounded?: boolean; // 直近で「囲まれ」状態だったか(助けてもらった時セリフの遷移検知用)
  companionMs?: number;    // プレイヤーと近距離で並走している連続時間(並走時セリフ用)
  moving?: boolean;        // チュートリアル追従NPC用: false=静止(歩行アニメを止めて0コマ目)。未指定=常時行進(従来)
  advanceZone?: 'none' | 'front' | 'side' | 'rear'; // 進軍方向基準の四方位。境界ヒステリシス用に保持。
  advanceDirX?: number;    // 拠点到達時も使う最後の有効な進軍方向
  advanceDirY?: number;
  advanceSpeedMult?: number;  // 現在の進軍速度倍率(0/0.5/0.7/1の間を加速中なら補間)
  advanceSpeedTarget?: number;
  advanceRampFrom?: number;
  advanceRampAt?: number;     // gameTime。加速はここから1秒。
  strongNear?: boolean;       // 強敵接近の111px入/150px出ヒステリシス
  helpRequested?: boolean;    // 実際に救援要請した後だけ5秒の進軍ボーナスを得る
  rescuedUntil?: number;      // gameTime。救援成立後の通常速度ウィンドウ
  // PACING_PUZZLE.md §17-14: このNPCが`escorts`へ現れた実時刻(Date.now())。出撃直後から
  // 居る通常ケースでは未設定(=フェードインなし・従来どおり登場演出の currentIntroFade に乗る)。
  // ウェルカム終了で`pendingEscorts`から出陣した個体だけに打刻し、短いフェードインを掛ける
  // (pixiScene.ts drawEscorts が参照。慣性MUST=パッと出て止まるは禁止)。
  appearedAt?: number;
  /** 苦戦の通信(後退/放置のセリフ)が流れた時、画面外の自動進行をこの gameTime まで止める(社長指示2026-10-07・utils/escortOffscreen.ts)。 */
  stallUntil?: number;
  /** 瀕死の後ずさり中(後ずさりを始めた瞬間の「下がる」台詞の立ち上がり検出用・設計書§13c-4)。 */
  lowRetreat?: boolean;
  /** 後ずさりの速さの立ち上がり 0..1 と、最後に下がった向き(畳む間も同じ向きへ減速する)。 */
  retreatK?: number;
  retreatDirX?: number;
  retreatDirY?: number;

  // ---- research/ESCORT_TARGETED.md: 体力・倒れる・起こす(判定はすべて store/utils。描画は読むだけ) ----
  // 時計はすべて gameTime(ms)。M0の随行2人(farBackdrop==='tutorial')には付けない(undefined=体力なし=従来どおり)。
  /** 体力(0..maxHealth)。プレイヤー最大体力×0.6(出撃中もプレイヤーの伸びに比例する)。 */
  health?: number;
  maxHealth?: number;
  /** 直近フレームの速度(px/s)。ボスの偏差撃ち(idolTick)が軍人の移動先を読むのに使う。 */
  vx?: number;
  vy?: number;
  /** 倒れた時刻。undefined=立っている。倒れている間は前進/射撃/滞在が止まり、狙われず・技も当たらない。 */
  downedAt?: number;
  /** 倒れ込みが地面に着いた瞬間の砂埃を出し済みか(store の stepEscortLife が1回だけ立てる。起きる/再び倒れるで落とす)。 */
  landedFx?: boolean;
  /** 起こす進み具合(ms・0..ESCORT_REVIVE_NEED_MS)。プレイヤーが半径内に居る間だけ伸び、離れると毎秒0.5秒ぶん戻る。 */
  reviveMs?: number;
  /** プレイヤーが起こす半径に入っているか(入った瞬間に軍人がプレイヤーの方を向く・進みの縁取りが灯る)。 */
  reviveNear?: boolean;
  /** この gameTime まで無敵(被弾後1秒/起き上がり後2秒)。 */
  invulnUntil?: number;
  /** 最後に被弾した時刻と被弾の向き(体の外向き単位ベクトル=描画の滑り・血・体力の線の表示に使う)。 */
  lastHitAt?: number;
  lastHitDirX?: number;
  lastHitDirY?: number;
  /** 被弾で射撃を止める期限(300ms)。 */
  fireHoldUntil?: number;
  /** 被弾のしゃがみの長さ(ms)。プレイヤーと同じ段(軽/中/重)で決まる。この間は動けず撃てない(社長指示2026-10-12「プレイヤーと同じ動き」)。 */
  hurtCrouchMs?: number;
  // ---- research/ESCORT_MELEE.md: 近接(ナイフ)。判定は utils/escortMelee、描画は読むだけ。時計は gameTime(ms) ----
  /** 近接の構え中(敵が間合いの中/振っている最中)=銃は撃たない。 */
  knifeMode?: boolean;
  /** 今の振りを始めた gameTime(溜め200→刃200)。 */
  knifeSwingAt?: number;
  /** 次に振れる gameTime(周期820ms)。 */
  knifeNextAt?: number;
  /** 振った向き(単位ベクトル)。 */
  knifeDirX?: number;
  knifeDirY?: number;
  /** この振りの当たりを出したか(1振り1回)。 */
  knifeHitDone?: boolean;
  /** 被弾の滑り(ノックバック): 始点→終点を ease-out で運ぶ。slideUntil を過ぎたら終わり。 */
  slideFromX?: number;
  slideFromY?: number;
  slideToX?: number;
  slideToY?: number;
  slideStartAt?: number;
  slideUntil?: number;
  /** 起き上がった時刻と起こし方('player'=起こされた/'self'=自力。自力は尺2倍で無言)。 */
  riseAt?: number;
  riseKind?: 'player' | 'self';
  /** 自力で起きた後の前進×0.5の期限。 */
  slowUntil?: number;
  /** 担当拠点の確保で全快した時刻(体力の線が満ちてから消える見せ方の起点)。ついてくる間の回復で満タンになった時も打つ(ESCORT_FOLLOW §5b S-1 の見せ方)。 */
  healedAt?: number;
  /** ついてくる間の回復で体力が増えた最後の時刻(回復している間、体力の線を出す=ESCORT_FOLLOW §5b S-1 の見せ方)。 */
  healingAt?: number;
  /** 台詞のフック(§7): 直近に入った場面。次の担当が文言を載せる。倒れた/起こされた/ボスの赤い予告が自分に掛かった。 */
  lastScene?: { kind: 'downed' | 'revived' | 'targeted'; at: number };
  /** このフレームにこの軍人を狙っているボスのid(「ボスの赤い予告が自分に掛かった瞬間」の検出用・新規に増えた時だけ場面を打つ)。 */
  hatedByBossIds?: string[];

  // ---- research/ESCORT_FOLLOW.md: 拠点を開けた軍人が、その担当区域の中だけついてくる(判定は utils/escortFollow.ts・描画は読むだけ) ----
  /** 'follow'=プレイヤーについて歩く / 'return'=区域を出たので拠点へ帰る。未設定=通常(拠点の縁を巡回)。 */
  followState?: 'follow' | 'return';
  /** ついてくる時の後ろ斜めの基準の向き(なましたもの・utils/escortFollow.ts nextFollowHeading)。 */
  followHead?: { dx: number; dy: number; ax: number; ay: number };
  /** 区域の判定(入りの余白/出の余白のヒステリシス保持)。 */
  followInZone?: boolean;
  /** ついてくる/帰る動きの慣性の現在の速さ(px/s)。この枝が動かした直後のフレームだけ値がある(他の枝が動かしたら消える)。 */
  followSpeed?: number;
  /** 帰る前の見送りの期限(gameTime ms)。 */
  followPauseUntil?: number;
  /** 止まっている所から動き出す反応の遅れの期限(gameTime ms・個体で150〜250ms)。 */
  followWakeAt?: number;
  /** ステージ4のジュンだけ: プレイヤーに離されている(「置いていかれそう」の一言のヒステリシス・utils/junEscort junLeftBehindStep)。 */
  junFar?: boolean;
  /** 担当拠点を解放した時刻(gameTime ms)。解放の直後に始まるついてくる動きでは台詞を出さない判定に使う。 */
  capturedAt?: number;
}

// 装備スキル(サブウェポンとは別系統のパッシブ能力)。最大2装備。入手はゴールドガチャ、装備画面で所持から2枠選択。
// レア度: normal/rare/super(超レア=死神/バーサーカー/スケーター)。
export type SkillKey =
  // 超レア。SKILL_BUILD_REDESIGN.md §4(社長承認・確定): crit-up/sniperはここへ昇格。
  | 'reaper' | 'berserker' | 'skater' | 'overclock' | 'crit-up' | 'sniper'
  // SKILL_BUILD_REDESIGN.md §32(社長仕様2026-10-01): 縮地。超レア・通常ガチャ枠。
  | 'shukuchi'
  // research/MUTANT_HERO.md §1b(社長指示2026-10-05): 英雄。英雄を昇天させた時だけ手に入る(ガチャから出ない)。
  | 'hero'
  // BOT_AND_GHOST.md G3: 守護霊(ゴースト助っ人)。ガチャからは出ない+最初から所持(社長指示)。
  | 'guardian-spirit' | 'ghost-helper' | 'ghost-slayer'
  // レア
  | 'knight' | 'exploder'
  | 'bomber' | 'fire-shooter' | 'bomb-counter' | 'combo-master'
  | 'knife-master' | 'rescue-signal'
  // 通常。§4: sharpshooter/ricochet/punisher(flashy)/benkei/reflexはここへ降格。
  | 'sharpshooter' | 'ricochet' | 'punisher' | 'benkei' | 'reflex'
  | 'gold-rush' | 'time-keeper' | 'ghost-shooter' | 'dog-run' | 'counter-master' | 'slasher'
  | 'attack-shooter' | 'runner' | 'seeker' | 'scrap-builder'
  | 'magnet' | 'last-magazine' | 'warm-up'
  // THEONE_ROUND2 §4(B12): スーパーアーマー。通常ガチャ枠。小さな被弾では吹き飛ばず・しゃがまず・動きも銃も止まらない。
  | 'super-armor'
  // PACING_PUZZLE.md §6.24 M48: 警察署アリーナ専用(ガチャからは絶対に出ない・GACHA_EXCLUDED_SKILLS)。
  | 'poi-bombing' | 'poi-guard' | 'poi-thrall'
  // SKILL_BUILD_REDESIGN.md §14(社長承認2026-08-13)・新スキル9種。§28(B7)で効果配線+
  // スターター入り済み(眠らせる仕組みNEW_SLEEPING_SKILLSは現在空配列)。
  | 'big-bullet' | 'ice-shot' | 'vampire' | 'incendiary-round' | 'execution-shock'
  | 'gravity-shot' | 'echo-shot' | 'barrage-king' | 'blood-treads';

// SKILL_BUILD_REDESIGN.md §23(消費カード5種・社長裁定2026-08-13「案B・30%60秒・あとは推薦で」):
// ガチャ外・デッキ所持に依存しない=全プレイヤー共通。ノーマル枠を1つ占有し、取得で即発動・
// 60秒で自動失効(温存不可)。名前・数値は全て叩き台(実機調整前提)。台帳は data/consumables.ts。
export type ConsumableKey = 'scrap-boost' | 'attack-doping' | 'speed-boost' | 'xp-boost' | 'protection';

// 四神舞(リズム)サブウェポン。リズム入力(タップ/フリック)で戦い、フリック4本パターンで
// 四神技(朱雀/玄武/青龍/白虎)を発動。状態は store に持ち、攻撃実行は useGameLoop が担う。
export type RhythmArrow = 'up' | 'down' | 'left' | 'right';
export type ShijinGod = 'suzaku' | 'genbu' | 'seiryu' | 'byakko';
// loop が消化する実行待ちアクション(store=判定/状態、loop=攻撃実行 の橋渡し)。
// atMs(社長指示2026-08-20「無理やりちょうどのタイミングでSEと動きを合わせる」=ジャスト吸着):
// その入力が取った拍の時刻(Date.now基準=拍グリッドと同じ時計)。B方式ではloopが**この時刻まで
// 実行を待つ**ことで、早めのタップでも攻撃の絵・SEが拍ぴったりに出る(遅れたタップは即時=過去へは
// 戻せない)。god/finish は atMs を持たず、直前のflickが実行された同フレームに続けて出る(順序保持)。
export type RhythmPending =
  | { kind: 'tap'; atMs?: number }
  | { kind: 'flick'; arrow: RhythmArrow; atMs?: number }
  | { kind: 'god'; god: ShijinGod; x: number; y: number }
  | { kind: 'finish' };
export interface RhythmState {
  active: boolean;
  interval: number;        // 1ビートの長さ(ms)。四神舞レベルのBPMで決まる(Lv1=600/Lv2=500/Lv3≈429)
  firstBeatAt: number;     // gameTime(ms) の beat index 0 の時刻
  expectBeat: number;      // 次に取るべき beat index(毎ビート入力が要る)
  prompt: RhythmArrow[];   // 現在の4矢印プロンプト(1本目=四神を決定)
  inputIndex: number;      // 一致した矢印数(0..4)
  inputArrows: RhythmArrow[]; // 実際に入力したフリック履歴(頭上表示用。末尾4つを表示)

  godSuccess: number;      // 四神技の成功回数(SHIJIN_FINISH_COUNT で全体フィニッシュ)
  comboStage: number;      // ミラーボール色段階(コンボから導出)
  lastInputAt: number;     // 連打デバウンス用
  lastJudge: 'none' | 'hit' | 'miss' | 'fire';
  lastJudgeAt: number;     // 演出用(gameTime)
  lastJudgeKind: 'tap' | 'flick' | 'none'; // 直近JUSTの種類(演出: タップ=サークル / フリック=矢印)
  lastJudgeArrow: RhythmArrow | null;       // フリックの向き(演出用。タップはnull)
  judgeSeq: number;        // JUST成功の通算回数(演出: 赤青緑黄を順番に光らせる巡回インデックス)
  lastTapAt: number;       // タップ成功の時刻(gameTime)。タップ発光演出に使用
  lastFinishAt: number;    // 四神技4回成功(全体フィニッシュ)の時刻(gameTime)。虹色演出に使用
  lastGod: ShijinGod | null;
  invulnUntil: number;     // 開始直後の無敵(gameTime, TODO仮値)
  byakkoUntil: number;     // 白虎の持続終了(gameTime)
  byakkoNextAt: number;    // 次の斬撃パルス
  byakkoHits: number;      // 斬撃回数(BYAKKO_MAX_HITS で打ち止め)
  pending: RhythmPending[];// loop が消化する実行待ち
}
export type ShopItemKey =
  | 'ammo-handgun'
  | 'ammo-shotgun'
  | 'ammo-rifle'
  | 'ammo-phill'
  | 'ammo-glauncher' // ★v0.25.4000: グレラン弾の独立販売(社長指示「グレランは弾を分けて」)
  | 'buy-phill'   // 研究所(lab テーマ)で武器商人が無料配布する PHILL 銃
  | 'dog'
  | 'class-skill'
  | 'medkit'
  | 'vaccine';

// ステージ見た目テーマ。屋外サバイバル構造のまま地面などのテクスチャを差し替える。
export type StageTheme = 'forest' | 'lab';

export interface WeaponMerchant {
  x: number;
  y: number;
  radius: number;
}

// gone = 過去のプレイで完了(納品)済みのステージ: 二人はそのステージに以後出現しない(社長指示v0.25.1684)。
// v2(二人組クエストv2・EVENT_QUEST_DESIGN.md §2-2B)で6値へ拡張:
// hidden(0:00〜レスキュー出現前 / 裏ボス戦闘中) → rescue(出現〜囲いクリア) → accepted(囲いクリア〜城ボス撃破)
// → warping(撃破〜帰還サークルへの飛来) → delivering(帰還サークル到着〜納品成立) → completed(納品後)。
// gone は resetGame の qGone の1箇所だけが書く(§2-1)。状態遷移の書き手は useGameLoop の二人組ブロックのみ
// (§2-2B)——このコミットでは型と初期値だけを直し、遷移そのものは書かない(B1「型と器」)。
// ★v4(社長指示2026-09-14・EVENT_QUEST_DESIGN.md §2-18): 'briefed'=5:00の通信が終わった(受注済み・まだ場に居ない)。
// 'rescue'/'accepted'(レスキュー地点の段)は v4 で到達不能(DUO_RESCUE_PHASE_ENABLED=false)。型は残す。
export type EventQuestStatus = 'hidden' | 'briefed' | 'rescue' | 'accepted' | 'warping' | 'delivering' | 'completed' | 'gone';

export interface EventQuestNpc {
  /** 描くだけの透明度(ステージ1の1周目の写しだけが付ける=救助の間に二人が抜けて戻る)。未設定=1。 */
  viewAlpha?: number;
  x: number;
  y: number;
  radius: number;
  status: EventQuestStatus;
  questIndex: number;
  fadeStartedAt: number;
  // 会話サークル内の滞在時間(ms)。3秒(EVENT_QUEST_DWELL_MS)で自動受領(社長指示v0.25.1681=ポップアップ廃止・
  // 拠点解放と同じメーター表示)。サークル外へ出るとリセット。受領済みなら同じ3秒滞在で納品=完了。
  dwellMs: number;
  // 「直前のやり取り以降、一度サークルの外へ出たか」(生成直後は true=初回はそのまま受領可)。
  // false の間は滞在メーターが進まない=受領/納品の直後にその場に立ち続けても次の段階が即発火しない
  // (社長指示v0.25.1684の「また…すると完了」のガード。受領→納品→次クエスト受付の全てに適用)。
  leftSinceAccept: boolean;
  // v2(EVENT_QUEST_DESIGN.md §2-2B / §2-14)。飛び去り(warping前)・飛来(warping→delivering)を表す。
  // 状態遷移そのものはB2以降(useGameLoopの二人組ブロック)が書く。型と初期値だけがこのコミットの範囲。
  moveStartedAt: number;   // 移動段の開始 gameTime
  moveFromX: number;       // 移動の始点
  moveFromY: number;
  moveToX: number;         // 移動の終点
  moveToY: number;
  // 'crouch'|'flyout'|'flyin' の3段。「移動していない」を表す値が無かった(★v3 5巡目 監査(B)#8)ため
  // null を補う(発火条件「飛来/退場のどちらでもない」を null で表す)。
  movePhase: 'crouch' | 'flyout' | 'flyin' | null;
  // 現在の弧の高さ(px・0=接地)。弧を y に焼き込むと depthScale/zIndex/horizonActorAlpha が全部
  // y から作られるため描画が壊れる(§2-14「★二人組の接地影に高度を渡す」)。y は常に地面の足元Y。
  hopPx: number;
  // 囲いのトリガー円の半径。唯一の出どころは useGameLoop が出現時に代入する ARENA_EVENT_RADIUS
  // (§2-14「★半径の唯一の出どころ」)。このコミットでは未使用のプレースホルダ(B2で配線)。
  triggerRadius: number;
}

// Projectile types
export interface Projectile {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  speed: number;
  damage: number;
  direction: { x: number; y: number };
  weaponType: WeaponType;
  weaponKey?: string;
  ownerType?: EnemyType; // 敵弾の発射元タイプ(盾への被ダメージ算定などに使用)。
  ownerId?: string;      // 敵弾の発射元の個体ID(発射元が倒れたら在弾を消す等に使用)。
  /** research/ESCORT_TARGETED.md §5: 進軍NPCの弾(weaponKey='escort')を撃った軍人のid。ボスのヘイト(軍人ごとのバケツ)へ積む起因。 */
  escortId?: string;
  /** ★SAME_ARENA §9: 幻影の弾のクリ旗(ダメージは焼き込み済み=旗は被弾側の体勢削り+2/3減速の合図だけ)。 */
  pvpCrit?: boolean;
  /** 幻影の弾=生成時に対人スケール(PVP_DAMAGE_SCALE)を焼き込み済み。打ち返されて幻影に当たる時に2回掛けないための印(phantomScript.pvpHitDamageForGate)。 */
  pvpScaled?: boolean;
  // GHOST-BULLET-TECH(BOT_AND_GHOST.md §2.9・**記録専用**): 発射元の技キー(moveReaction.tsの台帳)。
  // 「弾も技」=被弾を技別の反応表へ帰属させ、守護霊が弾技ごとの得手不得手を再現するために持つ。
  // **判定・ダメージ・弾の挙動・ボス側には一切影響しない**(createEnemyProjectileが1箇所で付ける)。
  srcMoveKey?: string;
  /** ★体勢の削りの重みを引く「撃った技」のキー(utils/postureChip の形・research/dps-sim/POSTURE_SPEC.md §6 A4)。敵の弾は撃った瞬間の state から付く。 */
  postureKey?: string;
  /** ★打ち返した瞬間の、格闘の構えの倍率(普通0.5/ジャスト1・構えていない=1)。打ち返した弾が当たった時の削りに掛ける(§6 A10)。 */
  reflectGuardMult?: number;
  duration: number;
  createdAt: number;
  // 発射点(ワールド座標)。**storeへ挿入する合流点で必ず焼かれる**(ensureProjectileOrigin)ので、
  // 生成側の書き忘れで欠けることは無い。時刻ではなく「距離÷速度」で飛翔時間を出すために持つ
  // (createdAt は Date.now 基準=gameTime と混ぜられない/スロー・ヒットストップの影響も受ける)。
  // 反射(reflectProjectile)のたびに反射点へ打ち直す=常に「直近の飛翔」を表す。
  originX?: number;
  originY?: number;
  passthrough: boolean;
  hitEnemies: string[];
  // For piercing rounds: how many enemies the shot may pass THROUGH before it
  // despawns (so pierce:1 hits two enemies). Undefined = unlimited (the old
  // passthrough behavior for sniper/grenade).
  pierce?: number;
  hostile: boolean;
  /**
   * ★紫の文法(CLAUDE.md「色と形の文法」): **カウンター/打ち返しの対象外**。
   * research/SAME_ARENA.md O-3(幻影のサブウェポン)で新設。既定(未設定)=従来どおり**打ち返せる**
   * ので、この1行は既存の弾を1bitも変えない。
   * ※`combatTick.tickProjectilePlayerCollisions` の反射は**素通しで全hostile弾を返していた**ため、
   *   これを付けないと「紫のはずの技をカウンターで打ち返せる」=文法違反になる。
   */
  noCounter?: boolean;
  /**
   * ★視覚専用マーカー(SAME_ARENA O-3): 幻影が撒いた物=**紫**(=カウンターできない)。
   * `ownerGhost`(守護霊=青白tint)と同じ枠組みで、判定には一切使わない。
   */
  ownerPhantom?: boolean;
  reflected: boolean;
  // Gun crit flag — legacy generation-time roll. CRIT-UNIFY §9.1(this batch) stopped rolling
  // this at fire time; new code should carry `critChance` instead and roll at hit time
  // (per-target: bosses get ×0.5+floor5%, normal enemies use critChance as-is). The field is
  // kept (always false/undefined for player bullets now) only because pixiScene.ts/
  // renderUtils.ts still branch on it for the in-flight gold bullet tint — that visual can no
  // longer be pre-determined (a piercing shot may crit one enemy and not the next), so it now
  // simply never lights up pre-impact; the post-hit crit FX (ring/burst/gold number/stun) is
  // unaffected since those already run off `hitCrit` computed at impact.
  crit?: boolean;
  // Crit chance (0..1) the shot carries from fire time. Rolled per-target at hit time via
  // `projectileHitCritChance` (src/utils/critPenalty.ts) — NOT a fixed roll — so the same shot
  // can crit against one enemy and not another (relevant for piercing/passthrough rounds).
  critChance?: number;
  // 発射時に「確定ヘッドショット」と決まった弾(BOT_AND_GHOST.md §2.11 裁定4=守護霊のPHILL再現)。
  // 着弾時ロールを通さずクリ確定にする(プレイヤーのPHILLは着弾位置=頭部リージョンで判定するので
  // このフラグは使わない=常にundefined)。
  headshot?: boolean;
  // UNIQUE_WEAPONS.md §17-10(#U16裁定): レールガンの手動射撃(gameStore.fireRailgunShot)が立てる印。
  // collisionUtils.checkProjectileEnemyCollisions の「頭部リージョンで判定する」経路(PHILLの
  // weaponType==='phill-bullet'と同じテスト)だけを共有するためのフラグで、weaponTypeは'rifle'の
  // まま(=phill-bullet化しない。PHILL弾の他の性質=ボディ命中2倍ノックバック・専用の弾描画等は
  // 引き継がない・§17-10の注意書きどおり)。reflectProjectile(幻影の打ち返し)で必ず落とす。
  headshotEligible?: boolean;
  area?: number;
  count?: number;
  // Optional motion modifiers. Axes set `gravity` so they arc upward then
  // fall. Bibles use the orbit fields to circle the player continuously.
  // `followsPlayer` snaps the projectile to the player every frame (garlic).
  gravity?: number;
  orbitRadius?: number;
  orbitAngle?: number;
  orbitSpeed?: number;
  followsPlayer?: boolean;
  // Visual-only slide after a shoved static projectile (currently traps).
  // Gameplay position jumps to x/y immediately; renderer interpolates from
  // shoveStart* to the new x/y for a short seamless push-out.
  shoveStartX?: number;
  shoveStartY?: number;
  shoveStartAt?: number;
  shoveDuration?: number;
  // Decoy: the device travels in the throw direction until this timestamp
  // (Date.now ms), then holds position for the rest of its lifetime.
  decoyLandAt?: number;
  // Deployable shield: a static rear-guard wall. `direction` holds the outward
  // (front-facing) normal, snapped to an axis. `shieldHp` is the remaining
  // durability; each enemy body contact removes 1 (timed by SHIELD_HIT_INTERVAL).
  // `shieldMaxHp` is kept for the damage-state visual only.
  shieldHp?: number;
  /**
   * ★設置物の耐久(社長指示2026-08-24「それぞれに耐久値設定して」)。
   * 対象=タレット/デコイ/トラップ(盾は専用の `shieldHp` を従来どおり使う=体系が別)。
   * **敵対側(幻影)が置いた物をプレイヤーが近接で壊す**ための値。0以下で消滅。
   * 台帳は `gameStore.PLACED_DURABILITY`(1箇所)。
   */
  placedHp?: number;
  placedMaxHp?: number;
  /** 被弾時刻(描画のヒットフラッシュ用・判定には使わない)。 */
  placedHitAt?: number;
  shieldMaxHp?: number;
  // research/SHIELD_BLOCK.md: 盾が技を防いだ時の「押し戻し」(視覚のみ・耐久の赤い被弾フラッシュとは別)。
  // shieldGuardAt=この防ぎの始まり / shieldGuardLastAt=直近に防いだ時刻 / DirX,DirY=攻撃の進む向き(単位)。
  shieldGuardAt?: number;
  shieldGuardLastAt?: number;
  shieldGuardDirX?: number;
  shieldGuardDirY?: number;
  shieldHitAt?: number; // 直近に耐久を削られた時刻(Date.now)。描画側の被弾シェイク/フラッシュ用(視覚のみ)。
  // 防いだ演出の追加欄(第2回クリエイティブ監査 2026-10-18・視覚のみ/判定は読まない):
  // shieldGuardCX/CY=防いだ接点(世界px・光の集まる所と欠片の出る所) / shieldGuardHeavy=この防ぎの始まりがボス級(耐久が削れた)技か(押し戻しの大小)
  // shieldChipAt=耐久が実際に削れた時刻(Date.now・「欠けた」見え=暗く濁る)。
  shieldGuardCX?: number;
  shieldGuardCY?: number;
  shieldGuardHeavy?: boolean;
  shieldChipAt?: number;
  /** 防いだ時の光の色(0xRRGGBB・物理=白金 / 光線=その光線の色)。 */
  shieldGuardTint?: number;
  // Set when a melee shield-bash shoves the wall: the wall slides seamlessly,
  // then is force-destroyed once Date.now() reaches this timestamp (slide end).
  shieldBreakAt?: number;
  /**
   * ★B6(盾押し機構・research/AI_HUMANIZE.md §6・裁定済み#8): 押せるのは所有者だけ。
   * `ownerGhost`(守護霊=青白tint)と違い**判定に使う**(押し許可の主語)。
   * ★検収是正(C13): `undefined` は「'player'と同義」ではなく**押し不可**——movePlayer/守護霊/
   * 幻影のいずれの押し判定も `shieldOwnerKind !== 'player' | 'ghost-ally' | 'phantom'` の厳密一致で
   * ゲートしており、undefinedはどれとも一致しない。設置時に必ず明示すること(省略すると誰も
   * 押せない盾になる)。`shieldOwnerId` は ghost-ally/phantom の主語id(Summon.id / Enemy.id)。
   * player は null。
   */
  shieldOwnerKind?: 'player' | 'ghost-ally' | 'phantom';
  shieldOwnerId?: string | null;
  // Auto-turret: a stationary placed support unit (weaponType 'turret'). `direction`
  // holds the forward facing captured at placement. `turretMode` toggles between
  // 'forward' (tier-3 SMG, long straight line) and 'omni' (handgun, short radius)
  // when the player melee-hits it. `turretModeSwitchedAt` drives the swap VFX.
  turretMode?: 'forward' | 'omni';
  turretModeSwitchedAt?: number;
  // 発火ナイフ(weaponType 'fire-knife-projectile'): 敵に命中すると刺さり、`stuckToEnemyId`
  // の敵へ追従。`explodeAt`(Date.now ms)で範囲爆発。敵が死んでも最後の位置で爆発する。
  stuckToEnemyId?: string;
  isStuck?: boolean;
  // ホーミング弾: 追尾対象の敵ID。対象が消えた場合は直進。
  targetEnemyId?: string;
  // UNIQUE_WEAPONS.md §16-2(バッチC-2・誘導散弾SG shotgun-t3-homing): この弾(ペレット)が
  // homing-missileと同じ旋回式(gameStore.ts)を使うことを示す印。weaponType自体は'shotgun'の
  // ままにしたいため(既存のshotgun着弾処理・SE・描画分岐を変えない)、旋回の可否だけをこのフラグで
  // 別途開く。targetEnemyIdが対応する敵と一緒に使う(対象が消えたら直進=homing-missileと同じ規則)。
  homingPellet?: true;
  // research/NEW_GUNS.md §3(衛星弾): 誘導の旋回半径(px)の個別指定。未指定は誘導散弾と同じ40px相当
  // (homingShotgun.HOMING_PELLET_TURN_RADIUS_PX)。衛星弾の放った弾は「ゆるい誘導」なのでこれより大きい半径を持つ。
  homingTurnRadiusPx?: number;
  // 誘導散弾SG(社長指示2026-11-13「慣性を持って誘導」): 発射時のgameTime。撃ち出し直後は真っすぐ飛び、
  // その後この時刻からの経過で曲がる速さを0→全速へ上げる(homingShotgun.homingPelletTurnRampFactor)。
  // 未指定(衛星弾の放つ弾など)は従来どおり最初から全速。
  homingLaunchGameTime?: number;
  // UNIQUE_WEAPONS.md §16-2(バッチC-2・コイルSG shotgun-t2-coil・2026-09-07 C-2検収A-1で確定)。
  // 「中心線からの横ズレ」方式(coilShotgun.ts): coilAimDirX/Yは狙点方向(発射時に固定・以後は
  // 再追尾しない)、coilAmplitudePxはこのペレット固有の最大横ズレ(px・±COIL_AMPLITUDE_PX)、
  // coilLaunchGameTimeは発射時の`gameTime`(壁時計Date.now()だとスローモーション中に軌道の形が
  // 潰れるため=時計はgameTime、というA-1の要件)。毎フレーム
  // coilLateralOffsetPx(coilAmplitudePx, gameTime-coilLaunchGameTime, coilConvergeMs(speed))で
  // 横ズレを求め直し、狙点方向×前進距離+その垂線方向×横ズレ、で位置を再構成する(前フレームの
  // directionを種にしない=誤差を積み重ねない)。
  coilAmplitudePx?: number;
  coilAimDirX?: number;
  coilAimDirY?: number;
  coilLaunchGameTime?: number;
  // UNIQUE_WEAPONS.md §16-2/§17-5(バッチC-2・ガンブレード handgun-t3-gunblade限定): この弾が
  // 至近モード(近接系の強攻撃)で撃たれたことを示す印。useGameLoopの着弾処理がpiledriverと同じ
  // 枠組み(「新しい打撃種別は作らない」)で体勢削り分類を'heavy'に固定するために読む
  // (通常のクリ判定によるgun-crit分類とは独立=非クリでも必ずheavy)。
  explodeAt?: number;
  // ドローンブーメラン(weaponType 'drone-boomerang-projectile'): 行き('out')→停止('stop')→
  // 戻り('return')→消滅('done')。停止は回転+周囲パルス。戻りはプレイヤー現在地へ。
  boomPhase?: 'out' | 'stop' | 'return' | 'done';
  boomOriginX?: number;  // 投擲開始位置(飛距離計測の基点)
  boomOriginY?: number;
  boomMaxDist?: number;  // 行きの最大飛距離(Lv別)
  boomStopMs?: number;   // 停止時間(Lv別)
  boomStopUntil?: number; // 停止終了 Date.now(out→stop時に設定)
  boomBatAt?: number; // 近接で打ち返された時刻 Date.now(弾かれた勢い=出だしだけ速い・utils/boomerangBat)
  boomBatN?: number; // 続けて打ち返した回数(音が上がり火花が増える・1枚が消えるまで)
  boomBatCueAt?: number; // 戻りで近接の届く距離に入った時刻 Date.now(「今打てる」の光・1回の戻りに1回)
  // スキル弾フラグ。
  // ricochet: リコシェスキルで生成した跳弾。true の弾はもう跳ねない(二次跳弾を禁止)。
  ricochet?: boolean;
  // 社長指示v0.25.3300 跳弾覚醒(Lv3): 跳弾からもう1回だけ抽選できる。二次跳弾(ricochet2)で打ち止め。
  ricochet2?: boolean;
  // 社長指示v0.25.3300 覚醒(Lv3)の延焼付き弾: ラストマガジン覚醒(弾倉最後の1セット)と
  // エコーショット覚醒(複製弾)が立てる。命中処理が延焼弾(incendiary-round)Lv1相当の燃焼を適用する
  // (延焼弾も所持していればそちらのLvが勝つ)。
  bonusIncendiary?: boolean;
  // SKILL_BUILD_REDESIGN.md §28(B7): エコーショット(echo-shot)が複製した弾か。複製弾自身のクリ命中
  // では再複製しない(無限連鎖防止・跳弾のricochetフラグと同じ役割)。
  echoed?: boolean;
  // SKILL_BUILD_REDESIGN.md §28(B7/§28-1): 弾幕の王(barrage-king)が反射弾に載せる体勢削り倍率
  // (×1.5/1.75/2.0)。damageEnemyのpostureImpactMultへそのまま渡す(既定1=無改変)。
  // UNIQUE_WEAPONS.md §13-1(パイルドライバー)も同じ経路を流用する(新しい打撃種別は作らない)。
  postureMult?: number;
  // UNIQUE_WEAPONS.md §13-1(監査A-1「弾ノックバックの経路が無い」の是正): 弾命中時にknockbackEnemyへ
  // 渡すノックバック倍率。既定undefined=従来どおり弾はノックバックしない(全銃には入れない・
  // パイルドライバーの弾だけに付ける=社長裁定#U9)。
  knockbackMult?: number;
  /** ★武器の技(research/WEAPON_TECHNIQUES.md §2): この弾の体勢の削りの行(画竜点睛=15%)。命中側(useGameLoop)が銃の会心の行より先に読む。 */
  techPostureKey?: 'gun-tech-finishing';
  /** ★武器の技「ヘッドショット」の弾の溜めの段(1〜3)。命中の瞬間に寄り・全体停止・閃光を1発につき1回(utils/headshotImpact)。 */
  headshotStage?: 1 | 2 | 3;
  // explodeOnHit: 命中時に小爆発を起こす弾(ファイアシューター/ボムカウンター)。
  // explodeRadius/explodeDamageMult で爆発半径・周囲ダメージ倍率を指定。
  explodeOnHit?: boolean;
  explodeRadius?: number;
  explodeDamageMult?: number;
  // ボマー: 手榴弾が一度だけ子グレネードを散布して再アーム済みであることを示す(再散布の防止)。
  bomberSpawned?: boolean;
  // 社長指示v0.25.3438: グレネードガンt1/t2=手榴弾と同様に転がって、この道のり(px)に達したら爆発。
  // 値はt1=ショットガン距離/t2=ハンドガン距離(RANGE_BY_CATEGORY)。t3と流用弾(タレット/朱雀/爆撃の
  // 直進着弾爆発)には付けない=従来どおり。traveledPxは転がった道のりの累計(gameStoreの移動側が加算)。
  rollDetonatePx?: number;
  traveledPx?: number;
  // G2.6(BOT_AND_GHOST.md §2.8)+v0.25.2472「全てプレイヤーと同じく青白くして」:
  // ゴースト(守護霊)がオーナーとして発動したサブウェポンの生成物マーカー。**視覚専用**
  // (レンダラが青白tint/霊体αに使うだけ。判定・ダメージ・CD・挙動には一切使わない)。
  ownerGhost?: boolean;
  /**
   * research/TELEGRAPH_FIXES.md N12: 幻影が置いたタレットの、置いた幻影の id(地雷の `ownerGhostId` と同じ意味)。
   * 消滅爆発の半径を**その幻影のビルド**で決めるために、設置の時に焼く。プレイヤー・守護霊のタレットは省く。
   */
  ownerGhostId?: string;
  /** 武器の熟練度スキル: 1回の発射ごとの番号(散弾の粒は同じ値)。崩し弾(散弾)・会心の返しを1射撃に1度へ束ねる。 */
  shotId?: string;
  /** 跳弾が何段目か(親の弾=0)。跳弾の冴えで段の上限が伸びる(utils/weaponSkills.wsRicochetMaxChain)。 */
  ricochetDepth?: number;
  /**
   * 熟練度(research/MASTERY.md v2.1 A-7・A-8): この弾/置き物の当たりのキー。作る所で持ち主を見て入れ、当たる所で掛けて包む。
   * 跳弾・写し弾は親の値を写す。未指定=本人の銃の弾と分かる物だけその銃(武器ごと)・それ以外 `none`(utils/weaponUtils.ts の projectileMasteryKey)。
   */
  masteryKey?: MasteryKey;
  /**
   * 守護霊が作った弾/置き物の熟練度の倍率(作る所で守護霊の記録の値から確定する)。当たる所はあればこれを掛け(utils/mastery.ts の
   * objectMasteryMult)、貯めるキーは `masteryKey`(=`none`)のまま。守護霊の物から出た子(ボマーの子・跳弾・氷片等)は親の値を写す。
   * 本人の物は省く。幻影の銃の弾は守護霊と同じ作り口(weaponUtils の buildGhostGunShots)を通るので 1 が入る
   * (幻影の疑似プレイヤーは焼き値が空=倍率1)。それ以外の幻影の物は省く。
   */
  masteryMult?: number;
  // UNIQUE_WEAPONS.md §16-2(バッチD・ロケットランチャー glauncher-t1-rocket限定): 「溜め(500ms)」を
  // 「弾を速度0のままその場に置く」ことで表現する(fireWeaponが発射直後の1回だけ設定する)。
  // rocketChargeUntil(gameTime)まではspeedが0=通常の敵衝突判定がそのまま拾うので
  // 「溜め中でも弾頭に敵が接触すればその場で爆発」は専用コード無しで成立する。
  // rocketLaunchSpeedは「本来の飛翔速度」。★A-9(発射の150ms ease-in)以降は**ease中に毎フレーム読む**
  // (旧コメントの「1回だけ使う」は誤り=検収2巡目B-1)。反射(reflectProjectile)でも、溜め中と
  // ease中はこの値を基準速度に使う(部分速度で反射すると二度と加速しない弾になるため=A-新1)。
  rocketChargeUntil?: number;
  rocketLaunchSpeed?: number;
  // ヨルムンガルドの弾幕C「凍てつく牙」(research/JORM_DANMAKU.md §10): 凍って速さ0で止まっている間に打ち返されても
  // 止まったままにならないよう、反射の基準速度の下限を持つ(reflectProjectile が max(speed, これ) を使う)。
  reflectBaseSpeed?: number;
  // ミーミルの紫の車輪(research/MIMIR_WHEEL.md)の追跡弾: 旋回の上限(rad/s)と、追跡をやめる時刻(Date.now ms)。
  // updateProjectiles が向きだけを毎フレーム寄せる。打ち返されたら捨てる(反射弾=直進)。
  hostileHomingTurn?: number;
  hostileHomingUntil?: number;
  // UNIQUE_WEAPONS.md §16-5c(バッチD検収A-9是正): 溜め終わり(発射)からROCKET_LAUNCH_EASE_MS(150ms)
  // の間、rocketLaunchSpeedを目標速度としてease-inする(0→本来速度)。rocketEaseUntilが設定されている
  // 間はp.speedを毎フレーム補間で書き換える(useGameLoopの専用tick)。ease完了で両方undefinedに戻す。
  rocketEaseUntil?: number;
}

// Pickup types
export interface Pickup {
  id: string;
  x: number;
  y: number;
  type: PickupType;
  value: number;
  // For 'weapon-drop': the catalog key of the dropped weapon. For
  // 'weapon-crate' this is left undefined (the weapon is rolled on open).
  weaponKey?: string;
  // True for supplies air-dropped onto the map at a random off-screen spot
  // (as opposed to dropping where an enemy died). These get a VS-style edge
  // arrow pointing the player toward them while they're off-screen.
  worldDrop?: boolean;
  // (旧 secret?: boolean=「秘密兵器箱」フラグは ★v0.25.3644 の金箱統一で撤去——
  //  当たりはスポーン時に type='bounty-chest' へ変化する形になった)
  // v0.25.3137(社長指示「ステージ7(ボスモードも)は、最初に宝箱が目の前に初期設置」):
  // 宝箱(type='chest')の**中身の種類**。未設定=従来のボスドロップ(装備の選択メニュー)。
  // 'boss-start' = ステージ7の開幕宝箱(tier2-3の銃1丁 + 3レベルアップ)。
  // ★型で分けたのは、id 文字列や value に意味を持たせると「どの宝箱か」が読めなくなるため。
  chestKind?: 'boss-start';
  // Optional art variant. Treasure uses 1-6 to select the supplied object art.
  variant?: number;
  // Optional short throw arc for spawned pickups. Used by Striker's magazine
  // so the item visibly pops out from the player before landing.
  throwFromX?: number;
  throwFromY?: number;
  throwStartAt?: number;
  throwDuration?: number;
  scatterRadius?: number;
  // GHOST-SUBS-FINAL(v0.25.2563): 守護霊が**自分で投げた自分の物**(クイックマガジン)の主語。
  // §2.11追補3「霊体は世界の物に触れない」の裏返しで、これは世界のドロップではなく本人の設置物
  // なので本人だけが拾える(プレイヤーの拾得判定からは除外し、守護霊は自分のだけを拾う)。
  ownerGhostId?: string;
  // SKILL_BUILD_REDESIGN.md §13-3(B0発注文): type='strap'の発生元タグ(計測専用・挙動には一切
  // 使わない)。生成時に発生源が分かる箇所でだけ付ける最小の変更(pickupの発生元をここ以外から
  // 逆引きする手段が無いため)。未設定=計測対象外(現状すべての 'strap' 生成箇所にタグ済み)。
  scrapSource?: 'kill' | 'box' | 'poi' | 'levelup' | 'other';
  // 訓練(M0)#10 の台本の武器箱(TUTORIAL_STAGE.md「★M0 #9・#10 実装仕様」): 中身は印のサブウェポンで固定。
  // 金箱への化け・銃の抽選・鉄くずのばらまきを通さない(addPickup / collectPickup が読む)。
  m0SubWeapon?: 'flare-gun';
}

export interface BreakableProp {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  footX: number;
  footY: number;
  scale: number;
  health: number;
  maxHealth: number;
  type: BreakablePropType;
  lastHit: number;
  // 緑卵(mine)のうち動いて撒かれた物(抱卵型/包囲)のみ: 撒かれた gameTime(寿命 EGG_TTL_MS の起点・v0.25.5068)。設置物は undefined。
  laidAt?: number;
  // 緑卵(mine)のみ(社長仕様v0.25.1846): 踏まれてアーム(起爆待ち)になったgameTime。
  // EGG_FUSE_MS後に爆発し、爆発範囲内の卵を連鎖アームする。undefined=未アーム。
  // 近接で割れば従来どおり無害解除(damageBreakablePropが除去=爆発しない)。
  armedAt?: number;
  /**
   * 訓練(M0)の逃げ道に台本が置いた松明(社長指示2026-11-29)。壊すと**弾薬とスクラップが必ず落ちる**
   * (抽選に任せない)。区域の生成(syncBreakableProps)で作り直されないよう、壊されるまで残す。
   */
  m0Scripted?: true;
}

export type BreakablePropType = 'torch' | 'mine' | 'uv-bar';

export interface CastleEvent {
  x: number;
  y: number;
  bossSpawned: boolean;
  bossSummonAt?: number; // ボス出現の魔法陣演出を再生する Date.now(ms)。描画(pixiScene)が参照。
  // v0.25.3983(社長指示2026-08-27「城ボス倒したら、城も崩れて消えて。方角のマークも消えてね」):
  // 城ボス撃破の瞬間(Date.now)。設定されると ①描画(syncCastle)が崩落(震え→加速沈下+フェード)を
  // 再生して以後描かない ②城の壁判定(resolveCastleCollision/弾の遮蔽)が消える ③方角マーカーが消える。
  collapsedAt?: number;
}

// 囲い系イベント(小イベント=短時間の強制アリーナ戦/ミニボス戦)。
// activeEvent が非nullの間は: プレイヤーを円内に閉じ込め、敵capを上げ、通常スポーナを止める。
// PACING_PUZZLE.md §17-12-c(ウェルカム台本のサークル化): 'welcome' は 'horde' を借りない新設の種別。
// confining の式(useGameLoop.ts)から明示的に除外する(=閉じ込めない・arenaEventCapを使わない)。
// 報酬経路(policeArena等)にも繋がない。
export type ActiveEventKind = 'horde' | 'boss' | 'rescue' | 'welcome';
export interface ActiveEvent {
  kind: ActiveEventKind; // horde=ゾンビ大量 / boss=ミニボス(giantbat) / rescue=救助ホールド / welcome=ウェルカム台本の段
  x: number;             // 囲い中心(world)
  y: number;
  radius: number;        // 囲い半径(閉じ込め円=円コリジョン)
  startedAt: number;     // gameTime(ms)。開始直後の誤終了防止グレースに使う
  endsAt: number;        // gameTime(ms)。制限時間の保険(これを過ぎたら強制終了)
  holdMs?: number;       // rescue: プレイヤーが円内に居た累計時間(ms)。RESCUE_HOLD_NEED_MS で成功。
  // PACING_PUZZLE.md §5.21 M20: プレイヤーを円内に拘束するか(省略時=true=従来どおり)。
  // 囲いゲート1(ソフト=出られる)だけ false を明示し、それ以外(horde/boss/ゲート2)は従来どおり拘束する。
  confinesPlayer?: boolean;
  // PACING_PUZZLE.md §5.21-追補3(社長決定v0.25.1546): 円を敵に"入り自由"にするか(省略時=false=
  // 従来どおり「円外の非fromEvent敵は逃走モード」)。ゲート1だけ true を明示し、通常沸きのchaffが
  // 境界を越えて円内へ流れ込めるようにする(gameStore.ts の arenaConfiningFlee 参照)。
  permeable?: boolean;
  // PACING_PUZZLE.md §6.24 M48: 警察署アリーナ(寄り道POI)由来の horde イベントか。全滅クリア時に
  // 専用スキルを1つランダム付与する(useGameLoop の cleared 分岐が見る)。通常の退屈アリーナと
  // 挙動は同じ(kind:'horde'を共用)なので、この1フラグだけで報酬経路を分岐する。
  policeArena?: boolean;
  // 二人組クエストv2(EVENT_QUEST_DESIGN.md §2-4): レスキューの囲い(kind:'horde'を共用)由来か。
  // 通常の退屈アリーナと挙動は同じなので、この1フラグだけで完了判定/失敗処理の分岐を切り替える
  // (前例=同じ形の policeArena)。
  rescueQuest?: boolean;
}

// 紅き夜: 全敵ステータス2倍・経験値2倍・画面赤染め。警告10秒→本番20秒。拠点/商人で逃げられる。
export interface RedNight {
  phase: 'warning' | 'active';
  activeAt: number;  // gameTime(ms) — 'warning' → 'active' に切り替わる時刻
  endAt: number;     // gameTime(ms) — 'active' フェーズが終わる時刻
}

export type PickupType =
  | 'experience' | 'health' | 'magnet' | 'bomb' | 'chest'
  | 'strap' | 'treasure'
  | 'ammo-handgun' | 'ammo-shotgun' | 'ammo-rifle'
  | 'weapon-drop' | 'weapon-crate' | 'quick-magazine'
  | 'card-key' | 'lab-clear-item' | 'ammo-phill'
  // ★v0.25.3999: グレラン弾。実は以前からドロップ生成側が `ammo-${AmmoType}` で作っていて
  // (glauncher所持中に抽選で落ちる)、この列挙とキャストが4種と嘘をついていたため描画が
  // 代替の水色ドットに化けていた(社長報告「水色の四角いドット」の正体)。
  | 'ammo-glauncher'
  // 金箱(★v0.25.3644 社長裁定で統一): 見た目=gold-chest素材。出どころは②つ——
  // ①武器箱スポーン時に5%で変化(旧「秘密兵器箱」を改名・統一) ②賞金首討伐の確定ドロップ。
  // 中身=武器抽選3回+赤経験値20個+スクラップ10倍(旧中身のトレジャー×2+スクラップは削除)。
  | 'bounty-chest';

// 屋内(研究施設)ステージのギミック状態。
export interface LabDoor { id: string; rect: { x: number; y: number; width: number; height: number }; open: boolean; }
export interface LabButton { id: string; x: number; y: number; radius: number; pressed: boolean; opensDoorId: string; }
// 屋内の障害物プロップ(木の代わり)。x=中心 / y=足元(下辺) / variant=テクスチャ名 / rect=足元の当たり判定。
export interface LabProp { id: string; x: number; y: number; variant: string; rect: { x: number; y: number; width: number; height: number }; }

// Upgrade options
export interface UpgradeOption {
  id: string;
  name: string;
  description: string;
  // 'equipment'=装備取得(選択肢①進化/②補完・特殊)、'scrap'=スクラップ+50(選択肢③)、
  // 'heal'=HP30%回復(①②カンスト時の代替)、'knife'=ナイフを次Tierへ強化(選択肢③の25%置換)、
  // 'skill'=SKILL_BUILD_REDESIGN.md §12-1のスキル専業レベルアップ(新規取得 or Lv+1)、
  // 'consumable'=§23の消費カード(取得で即発動・60秒・ノーマル枠を1つ占有)。
  // 'weapon'/'passive'/'subWeapon' は旧仕様の残置。
  // 'stat'=research/LEVEL_GROWTH.md §11 代替a(社長裁定2026-09-13): スキル候補が枯れて3枚に足りない時だけ
  // 空き枠を埋める「体力 +10 / 攻撃力 +6%」のカード(底報酬。開始値・上がる速度は触らない)。
  type: 'weapon' | 'passive' | 'subWeapon' | 'equipment' | 'scrap' | 'heal' | 'knife' | 'skill' | 'consumable' | 'stat';
  statKind?: 'hp' | 'atk'; // type==='stat' 専用
  weaponType?: WeaponType;
  passiveType?: PassiveType;
  subWeaponKey?: SubWeaponKey;
  equipDefId?: string; // type==='equipment' のとき装備定義ID(data/equipment.ts)
  knifeKey?: string;   // type==='knife' のとき置換する次Tierナイフの CATALOG キー
  level: number;       // 装備=ランク(特殊=0)、scrap=獲得量、knife=次Tier。skill/consumableは使わない(常に0)。
  // type==='skill' 専用フィールド(§12-2軽微「levelを流用せず専用フィールドskillLv」)。
  skillKey?: SkillKey;
  skillCardKind?: 'new' | 'levelup'; // 新規取得 or 所持済みのLv+1
  skillRarity?: 'normal' | 'rare' | 'super'; // data/campaign.ts SkillRarity と同じ値域(循環import回避のため再掲)
  skillFromLv?: number; // 表示用の遷移元Lv(新規=0、Lv+1=現在Lv)
  skillLv?: number;     // このカードを取ると到達するLv
  // type==='consumable' 専用フィールド(§23)。
  consumableKey?: ConsumableKey;
}

export type PassiveType = 'maxHealth' | 'speed' | 'might' | 'area' | 'cooldown' | 'duration' | 'magSize' | 'reloadSpeed' | 'critChance' | 'stunDuration' | 'ammoDrop' | 'scrapGain';

// Game statistics
export interface GameStats {
  timeAlive: number;
  enemiesKilled: number;
  damageDealt: number;
  experienceCollected: number;
  maxLevel: number;
  maxCombo: number;
  strapsCollected: number;
  strapsSpent: number;
  treasuresCollected: number;
  damageTaken: number;     // 被弾総量(survivalScore用)
  // ★v0.25.3555(社長GO・AI実機テストの計器): 「きつい場面が足りない」を体感でなく数字で見るための2つ。
  // 総量(damageTaken)だけでは「1回大きく食らった」と「何度も削られた」が区別できないので回数を分ける。
  hitsTaken: number;       // 被弾**回数**(実ダメージが入った回数。amount>0のみ)
  minHpFrac: number;       // ラン中のHP最低値(0..1・health/maxHealth)。初期値1=無傷。
  meleeFinishers: number;  // 近接フィニッシュ(KILL!)回数(finisherScore用)
  eliteKills: number;      // エリート(pumpkin)撃破数
  bossKills: number;       // ボス(giantbat)撃破数
  maxAreaReached: number;  // PACING_REDESIGN.mdバッチ2(計測): ラン中に到達した最深エリアindex(0-4)。リザルト表示用。
  // PACING_PUZZLE.md §5.17 M14: ラン中に到達した最深距離(px・原点から)。maxAreaReachedはindexのみ
  // なので、境界までの残り距離("あと◯m")や自己最深比較には生の距離が要る。
  maxDepthDist: number;
  // PACING_PUZZLE.md §5.17 M14: ラン中に到達した最高ランク(1-7・七つの大罪)。リザルト「到達譜」用。
  maxRankReached: number;
}

// Input state — keyboard fallback only. Touch is handled directly by the
// VirtualJoystick component via swipeDirection.
export interface InputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  /** PC: Shift を押している間だけ歩く(社長指示2026-10-05・キーボードの移動にだけ効く)。 */
  walk?: boolean;
}

// Game area bounds
export interface GameBounds {
  width: number;
  height: number;
}

// Visual-only effects. The game loop spawns these and never reads them back;
// only the renderer consumes them. They have no gameplay impact.
/**
 * ★殺陣(research/KATANA_TSUBAME.md §4)。発動中だけ store に在る(時刻は Date.now)。描画は読むだけ:
 * 画面全体を赤で覆い(世界の上)、プレイヤーと targetId の敵だけを黒い影で、strikes の白い筋をその上に描く。
 * lastStrikeEndAt=最後の1発の止めが明ける時刻(ここから通常の画面へ戻り始める)・endAt=戻り切る時刻。
 */
export interface SatsujinState {
  targetId: string;
  /** 殺陣を出した主語(守護霊の id)。未設定=プレイヤー本人。体が飛ぶ・無敵・斬る主語はこの実体。 */
  ownerId?: string;
  startAt: number;
  lastStrikeEndAt: number;
  endAt: number;
  strikes: { fromX: number; fromY: number; toX: number; toY: number; at: number; stopMs?: number }[]; // stopMs=筋が相手の中心を通る所で絵の時計を止める長さ(描画だけ)
}

export type VisualEffect =
  | {
      kind: 'particle';
      id: string;
      x: number; y: number;
      vx: number; vy: number;
      color: string;
      size: number;
      createdAt: number;
      duration: number;
      drag?: number;
      liquid?: boolean;
      // 常に画面下方向へ加える重力加速度(px/s²)。血飛沫だけ指定=弧を描いて落ちる。
      // 未指定=0で従来の他パーティクル(火花/egg fluid等)は挙動不変。
      gravity?: number;
      // 血飛沫用(v0.25.2041): 速度方向に粒を伸ばして線状の飛沫として描く(描画のみ)。
      // 指定時はハイライト芯も白(未指定=既存の他パーティクルは見た目不変)。
      stretch?: boolean;
      // 点滅(社長指示2026-10-16・ゾンビで試し): 出た瞬間を白1コマ+寿命の途中で1回だけ明るく(utils/hitBlink.bloodFlashStrength)。
      flash?: boolean;
      // 薬莢(戦闘の手触り③・v0.25.4269): 固体の粒。通常合成・白熱芯なし・空中は spin(rad/s)で回り、
      // y が floorY に達したら1回跳ねて止まる(updateEffects・combatFeel.stepFloorParticle)。restedAt=止まった時刻。
      solid?: boolean;
      floorY?: number;
      spin?: number;
      restedAt?: number;
      // 血の滴(B10 血の覚醒・描画専用): この y に達したら止まって小さな点に変わり、0.3秒だけ地面に残る(垂れた血は足の線を越えて落ちない)。
      settleY?: number;
    }
  | {
      kind: 'damageNumber';
      id: string;
      x: number; y: number;
      /**
       * 当てた敵の足元(当たり判定の下端の中央・world)。名指し(enemyId)の数字だけ。描画だけが読む(?proj=1 で数字の置く点を
       * 当たった敵の体の相似で写す付け根=research/PERSPECTIVE_PROJECTION.md §3-7e)。判定・挙動には使わない。
       */
      footX?: number; footY?: number;
      value: number;
      color: string;
      createdAt: number;
      duration: number;
      crit?: boolean;
      // Optional override text (e.g. "+30" for ammo pickups, "Kill!"/"Counter!"
      // callouts). Falls back to the numeric value when absent.
      text?: string;
      // Optional font scale multiplier (callouts use a larger value).
      scale?: number;
      // Optional serif/mincho font (e.g. the katana "斬" callout).
      serif?: boolean;
      // LEVEL_GROWTH.md §11 代替b(社長裁定2026-09-13「1だけ はい」): 攻撃が変わるカードを取った後の**最初の1発だけ**、
      // 白→金へ光りながら出る(描画のみ・bitmap経路で tint を補間)。
      flash?: boolean;
      // Optional callout background tint (両サイドフェードの色背景。Counter=青/KILL=赤等)。指定時は縁取りを外す。
      bg?: number;
      // Optional: このms分は満alphaを保持してからフェード開始(未指定/0=従来どおり生成直後からフェード)。
      // KILL/カウンターのスローの「一番遅い」区間と文字の見え方を合わせるために追加。
      holdMs?: number;
      // research/NEW_GUNS.md §4(スキャンの印): 数字の縁取りの色(0xRRGGBB)。未指定=従来の黒フチのまま(描画のみ)。
      outline?: number;
      // 同上: 出だしだけ大きく出て縮む。popFrom=最初の倍率(scale に対する比)・popMs=縮み切るまでのms。未指定=従来の pop。
      popFrom?: number;
      popMs?: number;
      // WEAKNESS_LAB(research/GUN_WEAKNESS.md §5-2): 弱点で当たった数字=上へ飛び出し、重力で落ちて1〜2回跳ねて止まる(描画のみ・動きは utils/weakNumberBounce)。
      // bounceVx=横の初速(px/s・作る所で乱数)。未指定=従来の上昇とフェード。
      bounce?: boolean;
      bounceVx?: number;
      // 同上: 初速の倍率(大きい数字ほど速い×数字ごとの揺らぎ・作る所で1回だけ引く)。未指定=1。
      bounceLaunch?: number;
    }
  | {
      // 一枚絵のマーク表示(例: 刀フィニッシュの習字「斬」)。pop-in→保持→フェード。
      kind: 'image';
      id: string;
      x: number; y: number;
      createdAt: number;
      duration: number;
      texture: string;     // pixiTextures の論理名
      scale?: number;      // 表示スケール基準
      color?: string;      // 任意tint(未指定=素のまま)
      // v0.25.3078(社長指示「本体からそれらが扇状にドバッ!と全方位に飛んでいくモーション」):
      // 静止画エフェクトに**向き**と**外へ流れる速度**を持たせる。未指定なら従来どおり(回転0・静止)。
      rot?: number;        // ラジアン(絵の向き)
      driftX?: number;     // world px/秒(生成位置からの流れ)
      driftY?: number;
      // KILL時の首元斬撃(fx/kill-slash・社長指示2026-09-16)向けの拡張。未指定なら従来どおり
      // 1枚絵のまま(既存の呼び出し箇所は1つも挙動が変わらない)。
      cols?: number;       // 横並びシートのコマ数(未指定=1枚絵)。進捗(経過/duration)で自動送り、最終コマで停止(ループしない)
      additive?: boolean;  // 加算合成で描くか(未指定=従来の通常合成)。アルファ無し実写VFX素材(黒背景)用
      // カウンター成立のガラスの砕け(社長支給2026-10-01・クリエイティブ監査)向けの拡張。未指定=従来どおり。
      noPop?: boolean;     // 出だしの「大きく出て縮む」を掛けない(外へ飛び散る絵では運動が打ち消し合うため)
      fadeFrom?: number;   // フェードを始める進捗(未指定=0.7)。素材自身が消えていくシートは遅らせる
      frameEaseOut?: boolean; // コマ送りを ease-out にする(衝撃で速く進み、減速して滞空する)
      tint?: number;       // 0xRRGGBB の tint(未指定=素のまま)
      // 格闘(research/BRAWLER.md §7-6)向けの拡張。未指定=従来どおり。
      scaleX?: number;     // 縦横別の拡大(scale に掛ける。絵の向き rot の前の軸)
      scaleY?: number;
      moveX?: number;      // 寿命の間に加速→減速で動く量(world px)
      moveY?: number;
      alpha?: number;      // 不透明度の上限(既定1)
      // 格闘(社長指示2026-11-07「既存の素材をもっと色々活用して」)向けの拡張。未指定=従来どおり。
      frames?: string[];   // 別ファイルのコマ送り(例 fx/slash-burst-0..4)。進捗で送り、最終コマで止める(frameEaseOut も効く)。texture は1コマ目
      followPlayer?: boolean; // x,y をプレイヤーの中心からのずれとして読む(体と一緒に動く絵=飛び蹴りの筋)
      // 題字の出方(格闘の秘奥義の題字・research/BRAWLER.md §10-4)。少し大きく出て締まって止まり(ease-out)、一拍置いて少し膨らみながら抜けて消える。
      titlePop?: boolean;
      /** 寿命の間に大きさを growFrom 倍 → 1倍へ広げる(減速して止まる=1-(1-t)^growPow)。未指定=広げない(既存の全用途は不変)。 */
      growFrom?: number;
      /** 広がりの減速の強さ(既定3)。大きいほど出始めが速い。 */
      growPow?: number;
      /** 地面の層(足の下)に描く。未指定=従来どおり effectLayer。 */
      ground?: boolean;
    }
  | {
      // 倒した時の血の破裂(社長指示2026-10-27・描画専用=判定ゼロ・pixi/bloodBurst.ts)。粒の数は固定、敵の大きさで絵の大きさと距離が伸びる。
      kind: 'bloodBurst';
      id: string;
      x: number; y: number;  // 破裂の中心(敵の胴)
      floorY: number;        // 敵の足元(飛沫が落ちる床の高さ)
      angle: number;         // 主な向き(近接=プレイヤーへ=手前 / 銃=プレイヤーから遠ざかる=奥)
      reach: number;         // 主な飛沫が届く距離(world px)
      scale: number;         // 敵の大きさ(ゾンビ=1)
      melee: boolean;
      tx: number; ty: number; // 近接: 浴びたプレイヤーの足元(体に着地する滴の行き先)
      bodyH: number;          // 近接: 浴びたプレイヤーの背丈(滴が付く高さの元)
      createdAt: number;
      duration: number;
    }
  | {
      kind: 'ring';
      id: string;
      x: number; y: number;
      startRadius: number;
      endRadius: number;
      color: string;
      width: number;
      createdAt: number;
      duration: number;
      /** 広がりを減速させ(出始めが速く止まり際で緩む)、後半で消す。未指定=従来の一定の速さ(既存の全用途は不変)。 */
      easeOut?: boolean;
      /**
       * 半径(endRadius)が当たり判定の半径そのもの(爆発・押し返し・届く距離など)。描画だけが読む(?proj=1 で投影そのまま寝かせる・
       * 印の無い輪は閃光の輪=半径を s_fx/s 倍)。判定・挙動には使わない。research/PERSPECTIVE_PROJECTION.md §3-7g2。
       */
      judge?: boolean;
      /**
       * 線の太さの段(描画だけ)。'thick'=焼いた輪を1段小さい基準から拡大(線が約2倍太い)/'thin'=1段大きい基準から縮小(約半分)。
       * 未指定=従来どおり(既存の全用途は不変)。まとめて当てた時の弾ける輪(太く始まり外ほど細く)で使う。
       */
      weight?: 'thick' | 'thin';
    }
  | {
      // 爆発の6コマflipbook(社長支給ドット素材v0.25.3283「爆発 全部用」)。x/y=爆心、radius=判定半径。
      // 絵の幅は判定直径に合わせる(判定を持つ絵=サイズは判定準拠・派手側の多少のはみ出しは許容)。
      kind: 'explosion';
      id: string;
      x: number; y: number;
      radius: number;
      createdAt: number;
      duration: number;
      tint?: number; // 守護霊発は青白等(未指定=素のまま)
    }
  | {
      // スキル取得の炸裂(社長支給の実写VFX・v0.25.4343)。**プレイヤーの裏(groundLayer)に敷く**。
      // 大きさ=スキルのレベル / 色=レア度(白・青・金)。社長指示2026-09-16。
      kind: 'skillBurst';
      id: string;
      x: number; y: number;
      /** 表示高さ(world px)。最小でもプレイヤー(約64×52)より大きい。 */
      size: number;
      /** レア度の色(0xRRGGBB)。素材は白で焼いてあるのでここが見た目の色になる。 */
      tint: number;
      /** 個体ごとの回転(rad)と左右反転。**毎回同じ角度で出さない**ための判子崩し(v0.25.4344)。 */
      rot: number;
      flipX: 1 | -1;
      createdAt: number;
      duration: number;
    }
  | {
      // 近接ヒットの炸裂(社長支給の実写VFX・v0.25.4334)。爆発と同じ「連番テクスチャを尺で送る」型。
      kind: 'meleeHit';
      id: string;
      x: number; y: number;
      /** 表示高さ(world px)。 */
      size: number;
      /** 色寄せ(0xRRGGBB)。素材はシアンなので、既定は白へ寄せる。 */
      tint: number;
      createdAt: number;
      duration: number;
      /** 横の伸ばし(既定1)と向き(ラジアン・既定0)。格闘の掌底の横長の炸裂(research/BRAWLER.md §4)。 */
      sx?: number;
      rot?: number;
    }
  | {
      kind: 'flash';
      id: string;
      color: string;          // e.g. 'rgba(255,255,255,0.8)' — overlays whole screen
      createdAt: number;
      duration: number;
      // 明けの形(省略=従来どおり線形に抜ける)。'reveal'=最初の holdMs は濃いまま、その後 ease-out で抜ける
      // (暗転の底から目が慣れる・ファストトラベルの明け=research/FAST_TRAVEL.md)。
      curve?: 'reveal';
      holdMs?: number;
    }
  | {
      kind: 'trail';
      id: string;
      // Animated line from (fromX,fromY) toward player; rendered as a fading
      // streak that moves with the magnet pull.
      fromX: number; fromY: number;
      toX: number; toY: number;
      color: string;
      createdAt: number;
      duration: number;
      // ★一閃の通り道の止め(描画だけ): 経過 stopAt(ms)で絵の時計を stopMs だけ止める(寿命も同じだけ延びる)。
      stopAt?: number; stopMs?: number;
    }
  | {
      // SKILL_BUILD_REDESIGN.md §28(B7) 吸血: キル地点から**生きているプレイヤー位置へ**吸い込まれて
      // いく血粒(社長指示v0.25.3276)。終点は描画側が毎フレームのプレイヤー中心を読む(=ホーミング。
      // trailの固定終点では追従できないため専用kind)。視覚のみ・判定なし=分類②。
      kind: 'drain';
      id: string;
      fromX: number; fromY: number;
      createdAt: number;
      duration: number;
    }
  | {
      /**
       * ★鞭のしなり(スネア・社長指示2026-08-24「強いしなりを入れたスネアを実装したい。
       * 馬乗りには入ってるのにプレイヤーに入れてなかった。かなり強めに折れるくらいに入れたい」)。
       * 素材 `fx/whip-smear-0/1/2` の3コマ=**①小さく巻く → ②S字にしなる → ③伸び切って打つ**。
       * これは**前隙にそのまま対応する**: ①②が前隙(溜め)・③が判定の瞬間。
       * 判定を持たない「派手さの絵」(CLAUDE.md 2分類の②)なので、しなりは判定より**大きく**出す。
       */
      kind: 'whipsnare';
      id: string;
      /** 柄の位置(振り始めに焼く。以後この絵は本体に追従しない=空中に残る軌跡)。 */
      fromX: number; fromY: number;
      /** 振る向き(rad)。 */
      angle: number;
      /** 伸び切った時の長さ(=鞭の射程)。 */
      len: number;
      createdAt: number;
      /** この時間までが前隙(=しなっている間)。経過後は伸び切った③コマになる。 */
      windupMs: number;
      duration: number;
      /** ★3連撃の払い(rad・符号つき・0/未定義=まっすぐ)。鞭の本体(whiprope)と同じ回り方(utils/whipSwingMotion.whipRopeSweepOffset)。 */
      sweep?: number;
      /** ★3連撃の3段目(1/未定義=普通)。1より大きい時はしなりを頭上の後ろへ回り込ませてから振り下ろす(utils/whipSwingMotion.whipFinishSweepOffset)。 */
      pull?: number;
    }
  | {
      /**
       * ★鞭の普通の振りの本体の動き(社長「鞭はちゃんと鞭っぽくしならせてから叩きつける感じに」・utils/whipSwingMotion)。
       * まっすぐの鞭の絵をロープで曲げて、引く→溜め→打ち出し→前隙の終わり(=判定の時刻)でまっすぐ伸び切る→たるんで消える。
       * 手元はプレイヤーの今の中心に付いて行く。判定は持たない(形は描画が純関数から毎フレーム作る)。
       */
      kind: 'whiprope';
      id: string;
      /** 振りの向き(rad)。 */
      angle: number;
      /** 伸び切った時の長さ(=鞭の射程)。 */
      len: number;
      createdAt: number;
      /** 前隙(=パチンの時刻)。 */
      windupMs: number;
      duration: number;
      /** ★3連撃の払い(rad・符号つき・0/未定義=正面へまっすぐ)。横から入り、パチンの瞬間に angle でまっすぐ・その後は勢いで少し流れる(utils/whipSwingMotion.whipRopeSweepOffset)。 */
      sweep?: number;
      /** ★3連撃の3段目の引きの量(1/未定義=普通・utils/whipSwingMotion.WHIP_ROPE_FINISH_PULL=一番大きく振りかぶる)。パチンの時刻は変えない。 */
      pull?: number;
      /** ★3連撃の段(1=右から・2=左から・3=もう一度右から一番大きく・utils/whipSwingMotion.whipRopePose)。未定義=pull から(>1 で3段目・それ以外は1段目)。 */
      stage?: 1 | 2 | 3;
      /** ★自分の振りの止め(ヒットストップ・描画だけ・utils/meleeHitstopTiming): 絵の時計(createdAt からの ms)を stopAt の所で stopMs だけ止める。寿命も stopMs だけ延びる。 */
      stopAt?: number;
      stopMs?: number;
    }
  | {
      // 鞭: 全長を即表示してフェードする太い帯(=当たり範囲)+ 明るい芯。
      kind: 'whip';
      id: string;
      fromX: number; fromY: number;
      toX: number; toY: number;
      halfWidth: number; // 当たり帯の半幅(px)
      color: string;
      createdAt: number;
      duration: number;
    }
  | {
      kind: 'dogFetch';
      id: string;
      fromX: number; fromY: number;
      targetX: number; targetY: number;
      toX: number; toY: number;
      createdAt: number;
      pickupAt: number;
      duration: number;
    }
  | {
      // 柔らかい煙(土煙)。光の型(soft glow)を通常合成・低く横長に置き、ゆっくり広がって薄れる(描画だけ・判定なし)。
      // 変異塊(research/LAB_CRAWLER.md §4)の壁の崩れ・現れ・沈み・叩き付けの擦り跡で使う(点の粒は破片だけに減らした)。
      kind: 'smoke';
      id: string;
      x: number; y: number;
      w0: number; w1: number; // 幅(出た時→消える時・px)
      hRatio: number;         // 高さ÷幅(低く横長=0.3前後)
      tint: number;           // 0xRRGGBB
      alpha: number;          // 最大の濃さ
      createdAt: number;
      duration: number;
      driftX?: number;        // world px/秒(ゆっくり流れる)
      driftY?: number;
    }
  | {
      // Fixed-radius radial light that fades in place (no expansion). Used to
      // flash the counter's reach when it fires.
      kind: 'glow';
      id: string;
      x: number; y: number;
      radius: number;
      color: string;          // base rgb, e.g. 'rgba(251,191,36,'  — alpha appended
      createdAt: number;
      duration: number;
      // SKILL_BUILD_REDESIGN.md §24: 強glowの「絵」(半径・α)はそのまま出しつつ、pixiScene.ts の
      // 支配光(syncShadowsV9のglowLights=CLAUDE.md「投影影」)への参加だけを断つオプトアウト。
      // 既定undefined(=false)なので既存の呼び出しは1件も挙動が変わらない(視覚専用フラグ)。
      noShadow?: boolean;
      // 体の高さで光る点(ステージ7のグレンの胸の光・research/GLEN_TRANSFORM.md)。(x, y) は旧方式の絵の点
      // (=地面の点 (x, y + lift) を lift だけ上へずらした点)。新方式(proj)の描画は地面の点を投影して lift×σ 持ち上げる。
      lift?: number;
    }
  | {
      // 銃弾ヒット時、被弾敵の背中側(=弾の出口方向)へ生やす火の破裂(2コマ flipbook の立ち絵)。
      // angle=噴射方向(rad・+x基準。素材は右向き)。len=表示する炎の長さ(px)。anchorは元の左中央(根元)。
      kind: 'firejet';
      id: string;
      x: number; y: number;
      angle: number;
      len: number;
      createdAt: number;
      duration: number;
    }
  | {
      // 血飛沫(3コマ flipbook)。銃=被弾敵の背中側(弾の出口方向)へ/近接(melee)=敵からプレイヤーへ向かって飛ぶ。
      // angle=飛散方向(rad・+x基準)。len=噴出の長さ(px)。anchor=傷口(尖端)。素材の向きはmeleeで逆(描画側で吸収)。
      kind: 'blood';
      id: string;
      x: number; y: number;
      angle: number;
      len: number;
      createdAt: number;
      duration: number;
      melee?: boolean;
    }
  | {
      // A short slash streak drawn on an enemy struck in melee.
      kind: 'slash';
      id: string;
      x: number; y: number;
      angle: number;          // radians
      length: number;
      color: string;
      createdAt: number;
      duration: number;
      face?: number;          // 斬撃の向き(1=右向き=左下→右上 / -1=左向き=反転)。未指定=1。
      katana?: boolean;       // プレイヤーの刀(刀/小烏丸)の斬撃=刀用の斬撃シート(fx/katana-slash-sheet)で描く。未指定=従来の slash-streak。
      katanaMove?: 'swing' | 'issen' | 'tsubame' | 'satsujin' | 'kill'; // 刀の技の種類(尺の割合)。描画だけ。
      katanaFlip?: boolean;   // 上下の反転(切り下ろし)。連撃の偶数発・燕返し。描画だけ。
      down?: boolean;         // 従来の slash-streak の上下の反転=切り下ろし(左上→右下へ流れる)。ナイフの2段目(振り下ろし)の当たり。描画だけ。
      // 燕返しの1本の大きな斬撃(社長指示2026-11-22「燕返しの斬撃、一閃の範囲に刀斬撃の絵に変更」): 通り道の始点→終点のベクトル(px)。
      // あれば刃筋をこの向き・この長さに合わせる(x,y=通り道の真ん中)。描画だけ。
      katanaPathDx?: number;
      katanaPathDy?: number;
      /** ★自分の振りの止め(ヒットストップ・描画だけ・utils/meleeHitstopTiming): 絵の時計(createdAt からの ms)を stopAt の所で stopMs だけ止める。寿命も stopMs だけ延びる。 */
      stopAt?: number;
      stopMs?: number;
      /** 斬撃の絵の回し(ラジアン・x,y を中心に・描画だけ・刀でない斬撃だけ)。武器の技の溜め斬りの十字。 */
      rot?: number;
      /** 斬撃の絵の濃さの倍率(加算の白を抑える・描画だけ)。未指定=1。 */
      alphaMul?: number;
      /** 斬撃の芯の色(描画だけ・刀でない斬撃だけ・素材の明るい所をこの色へ焼く)。未指定=素材の色のまま。武器の技の溜め斬りの金。 */
      tint?: number;
      /** 斬撃の縁の色(描画だけ・素材の暗いにじみをこの色へ焼く)。未指定=tint と同じ。溜め斬りの濃い金。 */
      edgeTint?: number;
    }
  | {
      // PACING_PUZZLE.md §5.23 M22 Group C3: 1スイング/1発で複数の敵に当たった時の
      // 「N HITS」バナー(プレイヤー頭上・bitmap-text)。countは表示する命中数。
      kind: 'multiHit';
      id: string;
      x: number; y: number;
      count: number;
      createdAt: number;
      duration: number;
      // v0.25.4277(社長裁定「キル数は頭上に」): 帯の語(既定 'HITS')。'KILLS'=連続撃破の数(倒すたびに置き直し・窓の間は居続ける)。
      label?: string;
      // 節目の段(0=節目でない)。積み上がる数は「跨いだか」で書き手が決めて渡す(描画側で count から再計算しない)。
      milestoneTier?: number;
    };
