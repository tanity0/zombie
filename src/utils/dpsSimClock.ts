// DPSシミュレーションの仮想の時計(research/DPS_SIM_PLAN.md 監査の反映 6「早送り」)。
//
// sim の間は、1回の描画(実の requestAnimationFrame 1回)の間に useGameLoop の1歩を**固定 dt(16.67ms)で N 回**まわす。
// その間 `Date.now()` は仮想時刻へ差し替える(ゲームの締切・ヒットストップ・リロード・演出の時刻は全部 Date.now 系なので、
// 仮想時刻で進めればゲームの中の時間の流れは本物と同じになる)。sim を抜けたら Date.now を元へ戻す。
//
// - useGameLoop は自分のループの rAF を `makeDpsSimRaf(window.requestAnimationFrame)` に通すだけ。sim でない読込では
//   実の rAF をそのまま返す=本編は1bitも変わらない。
// - 1回の描画で回す歩数は「歩数固定」か「実時間の予算(ms)」のどちらか。ヘッドレスの計測は予算で回す
//   (その間は描画を止めてよい=dpsSimFlag.setDpsSimRenderSuspended)。
// - ゲームの式・判定には一切触れない(時計と呼び出しの回数だけ)。
import { isDpsSimRun } from './dpsSimFlag';

/** 1歩の固定 dt(ms)。useGameLoop の上限(50ms)より十分小さい 60fps 相当。 */
export const DPS_SIM_STEP_MS = 1000 / 60;

type Raf = (cb: FrameRequestCallback) => number;

interface ClockState {
  active: boolean;
  /** 1回の描画で回す歩数(budgetMs=0 の時)。 */
  stepsPerFrame: number;
  /** 1回の描画で使ってよい実時間(ms)。0=歩数固定。 */
  budgetMs: number;
  /** 仮想の Date.now。 */
  virtualNow: number;
  /** 進めた歩数の合計(計測の検算用)。 */
  steps: number;
}

const clock: ClockState = { active: false, stepsPerFrame: 1, budgetMs: 0, virtualNow: 0, steps: 0 };
let realDateNow: (() => number) | null = null;
let afterStep: (() => void) | null = null;

/** 仮想の時計を始める(Date.now を差し替える)。 */
export const startDpsSimClock = (opts?: { stepsPerFrame?: number; budgetMs?: number }): void => {
  if (!isDpsSimRun()) return;
  if (!clock.active) {
    realDateNow = Date.now.bind(Date);
    clock.virtualNow = realDateNow();
    Date.now = () => clock.virtualNow;
    clock.active = true;
  }
  setDpsSimSpeed(opts ?? {});
};

/** 1回の描画で回す量を変える(歩数固定 or 実時間の予算)。 */
export const setDpsSimSpeed = (opts: { stepsPerFrame?: number; budgetMs?: number }): void => {
  if (opts.stepsPerFrame !== undefined) clock.stepsPerFrame = Math.max(1, Math.floor(opts.stepsPerFrame));
  if (opts.budgetMs !== undefined) clock.budgetMs = Math.max(0, opts.budgetMs);
};

/** 仮想の時計を止める(Date.now を元へ戻す)。 */
export const stopDpsSimClock = (): void => {
  if (!clock.active) return;
  clock.active = false;
  if (realDateNow) Date.now = realDateNow;
  realDateNow = null;
};

export const dpsSimClockActive = (): boolean => clock.active;
export const dpsSimClockSteps = (): number => clock.steps;
export const dpsSimClockSpeed = (): { stepsPerFrame: number; budgetMs: number } => ({ stepsPerFrame: clock.stepsPerFrame, budgetMs: clock.budgetMs });

/** 1歩の後に呼ぶ(計測)。null=外す。 */
export const setDpsSimAfterStep = (fn: (() => void) | null): void => { afterStep = fn; };

/**
 * useGameLoop のループの rAF / cancelAnimationFrame を包む。sim でなければ実の関数をそのまま返す。
 * sim の時は「次の1歩」だけを覚え、実の rAF 1回の中で N 歩まとめて呼ぶ(各歩の timestamp は 16.67ms ずつ進む)。
 */
export const makeDpsSimRaf = (realRaf: Raf, realCaf: (id: number) => void): { raf: Raf; caf: (id: number) => void } => {
  if (!isDpsSimRun()) return { raf: realRaf, caf: realCaf };
  let pending: FrameRequestCallback | null = null;
  let scheduledId = 0;
  let inBatch = false;
  let lastTs = 0;
  const runFrame = (realTs: number): void => {
    scheduledId = 0;
    if (!clock.active) {
      // 時計を止めている間(設定画面・結果の表示中)は実時間どおり=1回に1歩。
      const cb = pending;
      pending = null;
      lastTs = realTs;
      cb?.(realTs);
      return;
    }
    inBatch = true;
    const t0 = performance.now();
    let n = 0;
    try {
      while (pending) {
        const cb = pending;
        pending = null;
        clock.virtualNow += DPS_SIM_STEP_MS;
        lastTs += DPS_SIM_STEP_MS;
        cb(lastTs);
        clock.steps++;
        n++;
        afterStep?.();
        if (!clock.active) break;
        if (clock.budgetMs > 0 ? performance.now() - t0 >= clock.budgetMs : n >= clock.stepsPerFrame) break;
      }
    } finally {
      inBatch = false;
    }
    if (pending && !scheduledId) scheduledId = realRaf(runFrame);
  };
  const raf = (cb: FrameRequestCallback): number => {
    pending = cb;
    if (!inBatch && !scheduledId) scheduledId = realRaf(runFrame);
    return scheduledId || 1;
  };
  // 取り消し(ループのウォッチドッグ・アンマウント)。実の予約を取り消した時は「予約なし」へ戻す(戻さないと二度と回らない)。
  const caf = (id: number): void => {
    if (scheduledId && id === scheduledId) { realCaf(scheduledId); scheduledId = 0; }
    pending = null;
  };
  return { raf, caf };
};

// ── 早送りの詰まり所: ストアの1回の set が全項目(約670)を写す(zustand の Object.assign({}, state, partial))。
// 実測(ヘッドレス・v0.25.5963): 1歩の時間の約6割がこの写しで、写し1回 ≒ 90〜116μs(項目が多い物は V8 の遅い形になる)。
// sim の間だけ、**ストアの状態を写す時に限り**、同じ並び・同じ値の写しを「全項目を書いた1つの式」で作る(結果は Object.assign と同一)。
// ゲームの値・順番・参照の新しさは変えない(新しい物を返す・元は書き換えない)。sim でなければ一切入らない。
const realAssign = Object.assign;
type Cloner = (s: Record<string, unknown>) => Record<string, unknown>;
let fastSource: (() => unknown) | null = null;
let cloner: Cloner | null = null;
let clonerKeys: string[] = [];
const produced = new WeakSet<object>();
const buildCloner = (keys: string[]): Cloner =>
  new Function('s', `return {${keys.map(k => `${JSON.stringify(k)}: s[${JSON.stringify(k)}]`).join(',')}};`) as Cloner;
const isEmptyPlain = (o: unknown): boolean => {
  if (!o || typeof o !== 'object' || Object.getPrototypeOf(o) !== Object.prototype) return false;
  for (const k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) return false; }
  return true;
};
function fastAssign(target: object, ...sources: unknown[]): unknown {
  if (fastSource && sources.length === 2 && sources[0] && sources[0] === fastSource() && isEmptyPlain(target)
    && sources[1] && typeof sources[1] === 'object') {
    const src = sources[0] as Record<string, unknown>;
    const next = sources[1] as Record<string, unknown>;
    if (!cloner || !produced.has(src)) {
      // 自分で作っていない状態(初回・置き換え)は並びを読み直す。
      const keys = Object.keys(src);
      if (!cloner || keys.length !== clonerKeys.length || keys.some((k, i) => k !== clonerKeys[i])) { clonerKeys = keys; cloner = buildCloner(keys); }
    }
    const out = cloner(src);
    let added = false;
    for (const k of Object.keys(next)) { if (!(k in out)) added = true; out[k] = next[k]; }
    if (added) { clonerKeys = Object.keys(out); cloner = buildCloner(clonerKeys); }
    produced.add(out);
    return out;
  }
  return (realAssign as (t: object, ...s: unknown[]) => unknown)(target, ...sources);
}
/** sim の間だけ、ストアの状態の写しを速い式へ回す(getSource=いまのストアの状態)。null で戻す。 */
export const setDpsSimFastStateCopy = (getSource: (() => unknown) | null): void => {
  fastSource = getSource;
  if (getSource) (Object as { assign: unknown }).assign = fastAssign;
  else { Object.assign = realAssign; cloner = null; clonerKeys = []; }
};
