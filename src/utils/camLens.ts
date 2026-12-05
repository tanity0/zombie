// 画角の演出(research/TRUE_CAMERA.md §9-2c・§9-3)の純関数: 台本(いつ・どこまで寄せるか)と、r を動かすバネ(慣性 MUST)。
// store も PixiJS も読まない。useGameLoop は utils/camLensTick から呼ぶだけ(実装精度の規律4)。

/** r の範囲(§9-1: 下限=広角 1.0・上限=段1で測った 2.2)。 */
export const CAM_LENS_R_MIN = 1.0;
export const CAM_LENS_R_MAX = 2.2;
/** 速さの上限(ln r の上で・/秒・§9-2c の安全柵)。 */
export const CAM_LENS_V_MAX = 2.5;
/**
 * ③カウンターの寄せ(上げる移行)の時だけの上限(社長裁定 2026-12-05「カウンターの寄せの時だけ上限を外して 0.3 秒で寄せる」)。
 * 1.0→2.2 を 0.3 秒で寄せる臨界減衰の最大の速さ = ln2.2·(5.8/0.3)/e ≈ 5.61/秒 に余裕を足した値。戻し・他の場面は CAM_LENS_V_MAX のまま。
 */
export const CAM_LENS_V_MAX_COUNTER = 6.5;
/** その移行の速さの上限: ③カウンターの寄せの尺で、目標が今より上(寄せ)の時だけ CAM_LENS_V_MAX_COUNTER。 */
export const camLensVMaxFor = (T: number, xNow: number, targetR: number): number =>
  (T === CAM_LENS_SCENES.counter.inT && Math.log(clampR(targetR)) > xNow ? CAM_LENS_V_MAX_COUNTER : CAM_LENS_V_MAX);
/** 1フレームの dt の頭打ち(ms・§9-2c)。 */
export const CAM_LENS_DT_CAP_MS = 50;
/** 98% に着くまでの尺 T と ω の関係(ω ≈ 5.8 / T)。 */
export const CAM_LENS_OMEGA_T = 5.8;

/** 場面(§9-3a)。 */
export type CamLensScene = 'tech' | 'boss-windup' | 'counter' | 'attention' | 'heli' | 'air';
export interface CamLensSceneSpec {
  /** r の目標(★#12=B・★#11=C′ でカウンターは深い側)。 */
  r: number;
  /** 寄せの尺(秒)。ヘリは最初のフレームから望遠=移行なし。 */
  inT: number;
  /** 保つ間(ms・場面の合図が消えてから・カウンターは寄せの尺の後)。 */
  holdMs: number;
  /** 戻しの尺(秒)。 */
  outT: number;
}
/** 台本の表(§9-3a・★#12 社長決定: 技1.5・ボスの技1.7・カウンター2.2・アテンション2.2・ヘリ2.2/⑥空中1.7=社長 2026-12-05)。 */
export const CAM_LENS_SCENES: Readonly<Record<CamLensScene, CamLensSceneSpec>> = {
  tech: { r: 1.5, inT: 0.5, holdMs: 500, outT: 0.9 },
  'boss-windup': { r: 1.7, inT: 0.5, holdMs: 600, outT: 1.0 },
  counter: { r: 2.2, inT: 0.3, holdMs: 240, outT: 0.8 },
  attention: { r: 2.2, inT: 1.2, holdMs: 0, outT: 1.4 },
  heli: { r: 2.2, inT: 0, holdMs: 0, outT: 1.8 },
  // ⑥ プレイヤーが空中(社長「プレイヤーが空中に浮いてる時も望遠にして」2026-12-05): 空中の間+着地から 250ms。
  air: { r: 1.7, inT: 0.35, holdMs: 250, outT: 0.8 },
};
/** 重なった時の順(同じ r の時はこの順で理由を選ぶ=計器の表示だけ)。 */
const SCENE_ORDER: readonly CamLensScene[] = ['heli', 'attention', 'counter', 'boss-windup', 'air', 'tech'];

/** 試し(`?camfx=demo`): 基準↔2.2 を DEMO_PERIOD_MS ごとに往復。 */
export const CAM_LENS_DEMO_PERIOD_MS = 4000;
export const CAM_LENS_DEMO_T = 1.0;

/** 1フレームの合図(utils/camLensTick が store と技の読み口から集める)。時刻はすべて実時間(Date.now)。 */
export interface CamLensCue {
  /** 屋外(projCamOn('outdoor'))か。偽なら目標は常に基準。 */
  outdoor: boolean;
  /** ① 溜まっている(銃の技の readyAt が立っていて消えていない・抉り打ちが溜まっている)。 */
  techCharged: boolean;
  /** ① 技が出た(このフレームで・または技の動きの最中)。 */
  techFired: boolean;
  /** ② ボス(★#14「ボスのみ」)のどれかが溜めの州に居る。 */
  bossWindup: boolean;
  /** ③ 直近のカウンター成立の時刻(noteCounterCam)。 */
  counterAt: number;
  /** ④ アテンション(store.attention の startReal・ホールド・カットイン)。無ければ null。 */
  attention: { startReal: number; holdMs: number; cutinMs: number } | null;
  /** ④ アテンションの寄りの尺(ATTENTION_IN_MS)。 */
  attentionInMs: number;
  /** ⑤ ヘリの登場の着陸より前(introUntil=-1 の待ち・着陸まで)。 */
  heliBeforeLanding: boolean;
  /** ⑥ プレイヤーが空中に居る(地面から浮いている状態のどれか・utils/camLensTick が集める)。 */
  playerAir: boolean;
}

/** 台本の状態(場面ごとの「保つ」の終わり・前のフレームの目標)。 */
export interface CamLensScriptState {
  techUntil: number;
  techWasFired: boolean;
  bossUntil: number;
  /** ⑥ 着地してから保つ間の終わり(空中の間は Infinity 相当に毎フレーム延ばす)。 */
  airUntil: number;
  /** ⑤ を一度見た(最初のフレームの移行なしは出撃に1回)。 */
  heliSeen: boolean;
  /** 前のフレームの勝った場面(計器・下がる時の尺)。 */
  prevActive: readonly CamLensScene[];
  prevR: number;
  /** 今の尺(秒)。目標が変わらない間は保つ。 */
  T: number;
}
export const newCamLensScript = (baseR: number): CamLensScriptState => ({
  techUntil: -Infinity, techWasFired: false, bossUntil: -Infinity, airUntil: -Infinity, heliSeen: false, prevActive: [], prevR: baseR, T: 1,
});

export interface CamLensTargetOut {
  state: CamLensScriptState;
  r: number;
  T: number;
  /** 一番深い場面(基準なら 'base')。 */
  reason: CamLensScene | 'base';
  /** 移行なしで今の r を目標へ置く(⑤ の最初のフレーム)。 */
  snap: boolean;
}

const clampR = (r: number): number => Math.max(CAM_LENS_R_MIN, Math.min(CAM_LENS_R_MAX, r));

/**
 * 台本(§9-3): 合図から今の目標 r・尺・理由を出す。r目標 = clamp(max(基準, 生きている場面の r), 1.0, 2.2)(§9-3b)。
 * 尺: 目標が上がった時=上げた場面の寄せ T/下がった時=終わった場面の戻し T(同時に複数なら長い方)/同じ=前の尺のまま。
 */
export const camLensTarget = (st: CamLensScriptState, c: CamLensCue, now: number, baseR: number): CamLensTargetOut => {
  let techUntil = st.techUntil, techWasFired = st.techWasFired, bossUntil = st.bossUntil, airUntil = st.airUntil, heliSeen = st.heliSeen;
  const active: CamLensScene[] = [];
  let snap = false;
  if (c.outdoor) {
    // ① 溜めが生きている間+技が出てから 500ms。溜めが消えた・普通の離しは保たない。
    if (c.techCharged) { techUntil = Infinity; techWasFired = false; }
    if (c.techFired) { techUntil = now + CAM_LENS_SCENES.tech.holdMs; techWasFired = true; }
    if (!c.techCharged && !c.techFired && techUntil === Infinity) techUntil = -Infinity; // 溜めが消えた(撃たずに終わった)
    if (now < techUntil) active.push('tech');
    // ② 溜めの州の間+州を出てから 600ms(その間に次の溜めが来たら保ち続ける)。
    if (c.bossWindup) bossUntil = now + CAM_LENS_SCENES['boss-windup'].holdMs;
    if (c.bossWindup || now < bossUntil) active.push('boss-windup');
    // ③ 成立から 寄せの尺+保つ間。
    const cs = CAM_LENS_SCENES.counter;
    if (now >= c.counterAt && now < c.counterAt + cs.inT * 1000 + cs.holdMs) active.push('counter');
    // ④ ホールドの始まり(startReal + IN)から、ホールド+カットインの終わり(=戻りのパンの始まり)まで。
    if (c.attention) {
      const a0 = c.attention.startReal + c.attentionInMs;
      if (now >= a0 && now < a0 + c.attention.holdMs + c.attention.cutinMs) active.push('attention');
    }
    // ⑤ 着陸まで(最初のフレームから望遠=移行なし・出撃に1回)。
    if (c.heliBeforeLanding) {
      active.push('heli');
      if (!heliSeen) { heliSeen = true; snap = true; }
    }
    // ⑥ 空中の間+着地から 250ms(その間にまた浮いたら保ち続ける)。
    if (c.playerAir) airUntil = now + CAM_LENS_SCENES.air.holdMs;
    if (c.playerAir || now < airUntil) active.push('air');
  } else {
    techUntil = -Infinity; bossUntil = -Infinity; airUntil = -Infinity;
  }
  let r = baseR;
  let reason: CamLensScene | 'base' = 'base';
  for (const k of SCENE_ORDER) {
    if (!active.includes(k)) continue;
    if (CAM_LENS_SCENES[k].r > r) { r = CAM_LENS_SCENES[k].r; reason = k; }
  }
  r = clampR(r);
  let T = st.T;
  if (r > st.prevR + 1e-9) {
    T = reason === 'base' ? T : Math.max(1e-3, CAM_LENS_SCENES[reason].inT);
  } else if (r < st.prevR - 1e-9) {
    let outT = 0;
    for (const k of st.prevActive) if (!active.includes(k)) outT = Math.max(outT, CAM_LENS_SCENES[k].outT);
    if (outT <= 0) for (const k of st.prevActive) outT = Math.max(outT, CAM_LENS_SCENES[k].outT);
    if (outT > 0) T = outT;
  }
  return {
    state: { techUntil, techWasFired, bossUntil, airUntil, heliSeen, prevActive: active, prevR: r, T },
    r, T, reason, snap,
  };
};

/** 試しの目標(`?camfx=demo`): 4秒ごとに基準 ↔ 2.2。 */
export const camLensDemoTarget = (now: number, baseR: number): { r: number; T: number } => {
  const phase = Math.floor(now / CAM_LENS_DEMO_PERIOD_MS) % 2;
  return { r: phase === 1 ? CAM_LENS_R_MAX : clampR(baseR), T: CAM_LENS_DEMO_T };
};

/** バネの状態(x = ln r・v = dx/dt [/秒])。 */
export interface CamLensSpring { x: number; v: number; capped: number }
export const newCamLensSpring = (r: number): CamLensSpring => ({ x: Math.log(clampR(r)), v: 0, capped: 0 });

/**
 * 臨界減衰のバネを1フレーム進める(§9-2c): a = ω²(x* − x) − 2ωv・ω = 5.8/T。速度は持ち越す(目標が途中で変わっても)。
 * dt は 50ms で頭打ち。|v| ≤ 2.5/秒(上限で止めたフレームを capped に数える)。半陰的オイラーを 4ms 刻みで回す(行き過ぎを出さない)。
 */
export const stepCamLens = (s: CamLensSpring, targetR: number, T: number, dtMs: number, vMax: number = camLensVMaxFor(T, s.x, targetR)): CamLensSpring => {
  const dt = Math.max(0, Math.min(CAM_LENS_DT_CAP_MS, dtMs)) / 1000;
  const xt = Math.log(clampR(targetR));
  const w = CAM_LENS_OMEGA_T / Math.max(1e-3, T);
  let x = s.x, v = s.v, capped = s.capped;
  if (dt <= 0) return s;
  // 閉じた式(臨界減衰)で進める=刻みに依らず行き過ぎない。
  const e = x - xt;
  const ex = Math.exp(-w * dt);
  const c1 = e, c2 = v + w * e;
  let eN = (c1 + c2 * dt) * ex;
  let vN = (c2 - w * (c1 + c2 * dt)) * ex;
  if (Math.abs(vN) > vMax) {
    // 上限: この刻みは上限の速さで動かす(目標を越えない)。
    const sgn = Math.sign(vN);
    vN = sgn * vMax;
    const step = Math.min(Math.abs(e), vMax * dt);
    eN = e - Math.sign(e) * step;
    capped++;
  }
  x = xt + eN; v = vN;
  return { x, v, capped };
};
export const camLensR = (s: CamLensSpring): number => Math.exp(s.x);
