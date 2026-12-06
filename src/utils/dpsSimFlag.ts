// DPSシミュレーションモード(開発用・research/DPS_SIM_PLAN.md「★DPSシミュレーションモード 発注書」と「監査の反映」)の
// **判定と実行時の上書き値だけ**を持つ葉。
//
// 依存ゼロ(import なし)。store・useGameLoop・utils のどこから読んでも循環importにならない形にする
// (isGauntletRun / isBossMakerRun と同じ作法)。中身は「いま sim か」「sim が何を上書きしているか」の
// 置き場で、**判定や式は持たない**(式は本編の関数をそのまま通す=受け入れ条件1)。
//
// 本編(?dpssim=1 が無い読込)では DPS_SIM_URL=false で、下の関数は全て「何もしない」側を返す=1bitも変わらない。

/** この読込が DPSシミュレーションモードのページか(モジュールロード時に1回だけ読む=他のデバッグフラグと同じ作法)。 */
export const DPS_SIM_URL: boolean = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('dpssim') === '1';

let forcedForTest: boolean | null = null;
/** テスト専用: 判定を強制する(null=URLどおり)。 */
export const __setDpsSimRunForTest = (on: boolean | null): void => { forcedForTest = on; };

/**
 * ★sim 専用の判定(監査の反映 1「sim 専用の判定を1本」)。
 * 記録の関所(localStorage の封じ・守護霊のオンライン送信の停止)はこの判定で効かせる。
 * 熟練度・強化・ステージ倍率の**中立化には使わない**(本編と同じ式で効かせる)。
 */
export const isDpsSimRun = (): boolean => forcedForTest ?? DPS_SIM_URL;

// ── 時刻で決まっている事件(監査の反映 4: 既定で止める・1つずつ入れられる) ─────────────────────────────
export type DpsSimEventKind =
  | 'welcome'   // 出撃直後の囲い(ウェルカム)
  | 'gate'      // 囲いゲート①②(と、その先の天使)
  | 'arena'     // 囲い/大量発生/救助/退屈の囲い/警察署などの囲いイベント全般
  | 'rednight'  // 紅き夜
  | 'hunter'    // ハンター(凶悪ハンターを含む)
  | 'bounty'    // 賞金首(3:00)
  | 'castle'    // 城ボス・ストーリーボス(グレン)
  | 'mutant'    // 徘徊の変異体(英雄・解放軍・宇宙飛行・亡霊・拳鬼)
  | 'quest';    // サブクエスト・二人組などのクエスト
export const DPS_SIM_EVENT_KINDS: readonly DpsSimEventKind[] = ['welcome', 'gate', 'arena', 'rednight', 'hunter', 'bounty', 'castle', 'mutant', 'quest'];

/** sim が実行時に上書きしている値(出撃の前に dpsSim 側が置く。sim でなければ null)。 */
export interface DpsSimRuntime {
  /** 出撃先(getSelectedStageId の上書き。保存は書き換えない)。 */
  stageId: string;
  /** 強さに使う時刻(ms)。null=実時間どおり(gameTime)。台本の時計(gameTime)は0から進める(監査の反映 4)。 */
  strengthTimeMs: number | null;
  /** ランクの固定(1..7)。null=査定に任せる(監査の反映 5)。 */
  fixedRank: number | null;
  /** 入れる事件(既定=空=全部止める)。 */
  events: ReadonlySet<DpsSimEventKind>;
  /** クリティカルの扱い: roll=本編どおりの抽選 / always=常に / never=無し。 */
  crit?: 'roll' | 'always' | 'never';
  /** コンボ数の固定(0=実際に数える)と対象(コンボマスターの数 / 格闘の連続数 / 両方)。 */
  comboFixed?: number;
  comboTarget?: 'comboMaster' | 'brawler' | 'both';
}

let runtime: DpsSimRuntime | null = null;
/** sim の実行時の値を置く/外す(dpsSim 側だけが呼ぶ)。 */
export const setDpsSimRuntime = (r: DpsSimRuntime | null): void => { runtime = r; };
/** sim の実行時の値(sim でなければ null)。 */
export const getDpsSimRuntime = (): DpsSimRuntime | null => (isDpsSimRun() ? runtime : null);

/** 出撃先の上書き(sim でなければ null)。data/progress.getSelectedStageId が読む。 */
export const dpsSimStageOverride = (): string | null => getDpsSimRuntime()?.stageId ?? null;

/** 強さに使う時刻。sim で T が置かれていれば T、それ以外は渡された時刻そのまま(utils/timeDifficulty が読む)。 */
export const dpsSimStrengthTime = (gameTimeMs: number): number => {
  const r = getDpsSimRuntime();
  return r && r.strengthTimeMs !== null ? r.strengthTimeMs : gameTimeMs;
};

/** その事件を sim が止めているか(sim でなければ常に false=本編は1bitも変わらない)。 */
export const dpsSimBlocks = (kind: DpsSimEventKind): boolean => {
  const r = getDpsSimRuntime();
  if (!r) return isDpsSimRun(); // sim のページで設定前(=出撃前)は全部止める側
  return !r.events.has(kind);
};

/**
 * クリティカルの扱い(sim の設定)。本編の抽選の結果 `rolled` を受け取り、sim が常に/無しを選んでいればそれを返す。
 * sim でない・「実際の抽選」なら rolled をそのまま返す(=本編は1bitも変わらない)。
 */
export const dpsSimCrit = (rolled: boolean): boolean => {
  const m = getDpsSimRuntime()?.crit;
  return m === 'always' ? true : m === 'never' ? false : rolled;
};

/** コンボ数の固定値(その対象を固定していなければ null)。 */
export const dpsSimComboFixed = (target: 'comboMaster' | 'brawler'): number | null => {
  const r = getDpsSimRuntime();
  if (!r || !r.comboFixed || r.comboFixed <= 0) return null;
  const t = r.comboTarget ?? 'both';
  return t === 'both' || t === target ? r.comboFixed : null;
};

/** ランクの固定値(sim で固定していなければ null)。 */
export const dpsSimFixedRank = (): number | null => getDpsSimRuntime()?.fixedRank ?? null;

// ── 計測の口(本編の関数の中から「起きたこと」を知らせるだけ。値は変えない) ─────────────────────────────
export interface DpsSimHooks {
  /** ダメージの数字が出た(spawnDamageNumber の末尾)。 */
  onDamageNumber?: (value: number, crit: boolean, enemyId: string | undefined) => void;
  /** 拾い物が出ようとした(addPickup の入口。sim はここで落とさない)。 */
  onDrop?: (type: string, value: number) => void;
  /** 経験値が入ろうとした(gainExperience の入口。sim はここで入れない)。 */
  onXp?: (amount: number) => void;
  /**
   * 1発が敵の体力に適用された(damageEnemy の末尾・damageEnemy を通らない5関数の貯める口)。値は変えない。
   * real=実際に減った体力(残り体力で頭打ち)/amount=適用しようとした量。key=熟練度の出どころ(withMastery)。
   * via=適用点('damageEnemy' か、直接減らす関数の名と枝)。
   */
  onHit?: (h: DpsSimHit) => void;
  /** 体勢の削りの入口に来た(utils/bossPosture.applyBossPostureDamage)。blocked=削れなかった理由(null=削れた)。値は変えない。 */
  onPosture?: (ev: DpsSimPostureEvent) => void;
  /** 体勢が回復で戻った(tickBossPosture)。amount=戻った量。 */
  onPostureRecover?: (enemyId: string, amount: number) => void;
  /**
   * 紫の報酬が出た(applyBrokenMeleeFatal / applyBrokenGunReward が値を返した)。base=土台の部分(致命=土台×5 / 銃=土台)、
   * reward=報酬予算から出た分(致命=bossBreakRewardRemaining の残り / 銃=bonus)。この直後の onHit の1発が、その一撃の実際の当たり。
   */
  onPostureReward?: (ev: { enemyId: string; kind: 'fatal' | 'gun'; base: number; reward: number; maxHp: number }) => void;
}
export interface DpsSimPostureEvent {
  enemyId: string;
  enemyType: string;
  /** 削りの手段名(postureChip の PostureChip.src。例 'katana-issen' / 'counter:D1')。 */
  impact: string;
  /** 削りの%(体勢の最大値に対する%)。 */
  pct?: number;
  /** 削る前・後の体勢値(blocked の時は同じ)。 */
  before: number;
  after: number;
  max: number;
  /** この削りで崩れた(紫になった)。 */
  triggered: boolean;
  /** 削れなかった理由: cd=削りのCD / lock=再ブレイクのロック / broken=既に紫 / null=削れた。 */
  blocked: 'cd' | 'lock' | 'broken' | null;
  gameTime: number;
}
export interface DpsSimHit {
  enemyId: string;
  enemyType: string;
  amount: number;
  real: number;
  crit: boolean;
  key: string | null;
  execute: boolean;
  via: string;
  channel?: string | null;
  blast?: boolean;
  meleeFinish?: boolean;
  /** カウンターの反撃(damageEnemy の postureImpact='counter')。 */
  counter?: boolean;
}
let hooks: DpsSimHooks = {};
export const setDpsSimHooks = (h: DpsSimHooks): void => { hooks = h; };
export const dpsSimHooks = (): DpsSimHooks => hooks;

// ── ボスの出現の依頼(ボタン → useGameLoop のボスメーカーの出現ブロックが1回だけ取る) ─────────────────────
export interface DpsSimBossRequest { type: string; glenForm2?: boolean }
let bossRequest: DpsSimBossRequest | null = null;
/** ボスを1体出す依頼を置く(画面のボタン・__dpsSim から)。 */
export const requestDpsSimBoss = (req: DpsSimBossRequest): void => { bossRequest = req; };
/** 依頼を取り出す(useGameLoop が1フレームに1回呼ぶ。取ったら消える)。 */
export const takeDpsSimBossRequest = (): DpsSimBossRequest | null => {
  if (!isDpsSimRun()) return null;
  const r = bossRequest;
  bossRequest = null;
  return r;
};
// ── 移動の入力の上書き(ボス・研究所の置き敵へ寄る=監査後の追加 6/5)。useGameLoop の movePlayer の入力をこれに差し替える ──
export interface DpsSimMoveInput { up: boolean; down: boolean; left: boolean; right: boolean }
let moveInput: DpsSimMoveInput | null = null;
export const setDpsSimMoveInput = (i: DpsSimMoveInput | null): void => { moveInput = i; };
/** sim が寄っている間の入力(sim でない・寄っていなければ null=本編の入力のまま)。 */
export const dpsSimMoveInput = (): DpsSimMoveInput | null => (isDpsSimRun() ? moveInput : null);

/** sim が出した裏ボスの型(裏ボスのコントローラが掴む手掛かり)。null=出していない。 */
let simHiddenBossType: string | null = null;
export const setDpsSimHiddenBossType = (t: string | null): void => { simHiddenBossType = t; };
export const dpsSimHiddenBossType = (): string | null => (isDpsSimRun() ? simHiddenBossType : null);

// ── 描画の間引き(早送りの間は描画を止めてよい=監査の反映 6) ─────────────────────────────────────────
let renderSuspended = false;
const renderListeners = new Set<() => void>();
/** 描画を止める/戻す(PixiStage が ticker を止める)。 */
export const setDpsSimRenderSuspended = (on: boolean): void => {
  if (renderSuspended === on) return;
  renderSuspended = on;
  renderListeners.forEach(fn => { try { fn(); } catch { /* ignore */ } });
};
export const dpsSimRenderSuspended = (): boolean => isDpsSimRun() && renderSuspended;
export const onDpsSimRenderChange = (fn: () => void): (() => void) => {
  renderListeners.add(fn);
  return () => { renderListeners.delete(fn); };
};

// ── 出撃時の差し込み(resetGame の焼き込みへ。前例=utils/bossTest の setBossTestSkillInjection) ───────────────
// 保存(localStorage)には一切触れない。resetGame はこの値を**焼き込みの材料**として読むだけ(監査の反映 2)。
// 型は葉に置くため文字列で持つ(store 側で本編の型へ読み替える)。作るのは utils/dpsSimConfig の buildDpsSimInjection。
export interface DpsSimInjection {
  /** 銃(CATALOG のキー=種類とTierを含む)。 */
  gunKey: string;
  /** 2丁目の銃(別の種類のみ・null=なし)。持ち替えは本編どおり(最初は1丁目を構える)。 */
  gunKey2?: string | null;
  /** 近接武器(CATALOG の近接キー)。null=近接なし。 */
  meleeKey: string | null;
  /** サブウェポン(所持の並び)と各Lv。 */
  subs: string[];
  subLevels: Record<string, number>;
  /** スキルと各Lv(枠の数は設定側が決める=既定2)。 */
  skills: string[];
  skillLevels: Record<string, number>;
  /** 装備3枠(装備のid・空=なし)。 */
  equipment: { body?: string; arms?: string; accessory?: string };
  /** プレイヤーLv。 */
  playerLevel: number;
  /** 熟練度の焼き値(player.masteryMult と同じ形)。 */
  masteryMult: Record<string, number>;
  /** 強化の段(PlayerUpgradeState と同じ形・正規化済み)。 */
  upgrades: Record<string, { bought: number; active: number }>;
  /** ラン内の攻撃力カードの枚数。 */
  attackCards: number;
}
let injection: DpsSimInjection | null = null;
export const setDpsSimInjection = (inj: DpsSimInjection | null): void => { injection = inj; };
/** resetGame が読む。sim でなければ null。 */
export const getDpsSimInjection = (): DpsSimInjection | null => (isDpsSimRun() ? injection : null);

// ── 設定パネルが覆っている画面の割合(描画だけが読む。プレイヤーを「見えている所」の真ん中に映すため) ─────────
// 縦持ち=下(bottom)、横長=右(right)。値は画面(ウィンドウ)に対する割合 0..1。判定(湧き・回収・可視域)には使わない。
export interface DpsSimViewInset { right: number; bottom: number }
let viewInset: DpsSimViewInset = { right: 0, bottom: 0 };
/** パネルの実寸から置く(DpsSimRoot の ResizeObserver が呼ぶ)。 */
export const setDpsSimViewInset = (v: DpsSimViewInset): void => { viewInset = v; };
/** sim でなければ null(=本編の描画は1pxも変わらない)。 */
export const dpsSimViewInset = (): DpsSimViewInset | null => (isDpsSimRun() ? viewInset : null);
