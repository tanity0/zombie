// 戦闘カメラ(描画だけの後掛け)の純関数と値の表。PixiJS・store に依存しない=単体テストの対象。
// 手触り実験室(v0.25.6050)で試し、社長が本編へ採用した3つ(2026-12-03):
//  A. 戦闘中の漂い(横の揺れ+寄りの呼吸・長い周期・始まり/終わりは約1秒で滑らかに)
//  B. 大技の見せ場(強個体/ボス級の溜めの入りで、相手へ寄せる+少し寄る→戻る。予告と自機は画面の中に残す)
//  D. ピント送り(B・とどめでピント帯を相手の高さへ送って戻す)
// (C. 傾き=ダッチ・ロールは不採用=実験室だけ・utils/feelLabCamera。後掛けの式は回転も受けるが、本編では常に 0。)
// 描画だけ: 判定・座標・AI・湧き/回収の可視域(useGameLoop の推定・runZoomTarget・文脈ズーム)は1つも変えない。
// 合図=utils/battleCameraTick(書き手)・後掛け=pixi/battleCamRig(読み手)。

export const BATTLE_CAM = {
  // A. 漂い
  driftSwayFrac: 0.0125,   // 横の揺れ=画面幅の 1.25%(片側)
  driftBreathMean: 0.045,  // 寄りの呼吸の平均(4.5% 寄る)
  driftBreathAmp: 0.02,    // 呼吸の振れ ±2%(=1.025〜1.065。最小でも横の揺れぶんの寄りが残る=縁の外を見せない)
  driftRampMs: 1000,       // 戦闘の始まり/終わりで振れを 0⇄1 にする長さ
  combatNearPx: 520,       // この距離に生きた敵が居れば「戦闘中」
  bossEngagePx: 1400,      // 強個体/ボス級ならこの距離まで「戦闘中」
  // B. 大技の見せ場
  showInMs: 180, showHoldMs: 320, showOutMs: 420,
  showZoom: 0.08,          // 寄り +8%
  showPanFrac: 0.4,        // 相手と画面中央の差のうち、中央へ寄せる割合
  showCooldownMs: 3000,
  // D. ピント送り
  focusInMs: 140, focusHoldMs: 200, focusOutMs: 260,
  // 安全(見せ場(と実験室の傾き)の強さを、自機と相手と予告の代わりの点が画面の内側に残る所まで弱める)
  safeInsetFrac: 0.04,     // 画面の縁からこの割合の内側
  safeMarginPx: 48,        // 点のまわりに取る余白(画面px)
  suppressTauMs: 60,       // 自分の KILL/カウンターの寄りが始まったら見せ場を引っ込める速さ
} as const;

const TAU = Math.PI * 2;
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth01 = (u: number): number => { const t = clamp01(u); return t * t * (3 - 2 * t); };
export const easeOutCubic = (u: number): number => 1 - Math.pow(1 - clamp01(u), 3);
export const easeInOutCubic = (u: number): number => { const t = clamp01(u); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };

// ---- A. 漂い -------------------------------------------------------------------------------------------
/** 長い周期の正弦の和(-1..1)。周期は互いに割り切れない値=繰り返しが読めない。 */
export const driftWave = (tMs: number): { sway: number; breath: number } => ({
  sway: 0.62 * Math.sin(TAU * tMs / 7300) + 0.38 * Math.sin(TAU * tMs / 10100 + 1.3),
  breath: 0.65 * Math.sin(TAU * tMs / 8600 + 0.7) + 0.35 * Math.sin(TAU * tMs / 6100 + 2.1),
});
/** 振れの位相(0..1)を等速で進める。値として使う時は smooth01 を通す(始まり/終わりに加減速)。 */
export const stepDriftPhase = (phase: number, want: boolean, dtMs: number): number =>
  clamp01(phase + (want ? 1 : -1) * Math.max(0, dtMs) / BATTLE_CAM.driftRampMs);
/** 漂いの寄り(倍率)と横のずらし(画面px)。amp01=smooth01 済みの振れ。 */
export const driftPost = (tMs: number, amp01: number, W: number): { k: number; dx: number } => {
  const w = driftWave(tMs);
  const a = clamp01(amp01);
  return { k: 1 + a * (BATTLE_CAM.driftBreathMean + BATTLE_CAM.driftBreathAmp * w.breath), dx: a * BATTLE_CAM.driftSwayFrac * W * w.sway };
};
/** 戦闘中か(生きた敵が近い / 強個体・ボス級が交戦距離)。 */
export const battleCamCombat = (nearestMobPx: number, nearestBigPx: number): boolean =>
  nearestMobPx <= BATTLE_CAM.combatNearPx || nearestBigPx <= BATTLE_CAM.bossEngagePx;

// ---- B. 大技の見せ場 ----------------------------------------------------------------------------------
/** 溜めの州か(汎用 aiPhase の 'windup'・城ボスの 'g-*-windup'・ボスの '*-windup')。 */
export const isBigWindupPhase = (name: string | undefined): boolean => !!name && name.endsWith('windup');
/** 見せ場の始動を受け付けるか(冷却明け・自分の寄り演出の最中ではない)。 */
export const showcaseReady = (now: number, lastShowAt: number, punchActive: boolean): boolean =>
  !punchActive && now - lastShowAt >= BATTLE_CAM.showCooldownMs;
export const SHOWCASE_TOTAL_MS = BATTLE_CAM.showInMs + BATTLE_CAM.showHoldMs + BATTLE_CAM.showOutMs;
/** 見せ場の包絡線(速く寄って保持→ゆっくり戻る)。 */
export const showcaseEnv = (ageMs: number): number => {
  const { showInMs: i, showHoldMs: h, showOutMs: o } = BATTLE_CAM;
  if (!(ageMs >= 0) || ageMs >= i + h + o) return 0;
  if (ageMs < i) return easeOutCubic(ageMs / i);
  if (ageMs < i + h) return 1;
  return 1 - easeInOutCubic((ageMs - i - h) / o);
};

// ---- D. ピント送り ------------------------------------------------------------------------------------
export const FOCUS_TOTAL_MS = BATTLE_CAM.focusInMs + BATTLE_CAM.focusHoldMs + BATTLE_CAM.focusOutMs;
export const focusEnv = (ageMs: number): number => {
  const { focusInMs: i, focusHoldMs: h, focusOutMs: o } = BATTLE_CAM;
  if (!(ageMs >= 0) || ageMs >= i + h + o) return 0;
  if (ageMs < i) return easeOutCubic(ageMs / i);
  if (ageMs < i + h) return 1;
  return 1 - easeInOutCubic((ageMs - i - h) / o);
};
/** ピント帯の焦点Y(世界)。w=focusEnv。 */
export const focusPullY = (baseY: number, targetY: number, w: number): number => baseY + (targetY - baseY) * clamp01(w);

// ---- 後掛けの変換(画面の中心まわりに 寄り k・回転 θ・ずらし d) ------------------------------------------
export interface CamPost { k: number; theta: number; dx: number; dy: number }
export const POST_IDENTITY: CamPost = { k: 1, theta: 0, dx: 0, dy: 0 };
/**
 * 黒い角を出さない最小の寄り。画面(W×H)を中心まわりに θ 回して k 倍し d ずらした絵が、元の画面の矩形を覆い切る条件
 * (=画面の4隅の逆写像が元の矩形の中)。元の矩形の中身は常に描かれている(本編の不変条件)ので、ここを守ればどのズーム
 * (ZOOM_MIN_ABS の最大の引きでも)黒い角は出ない。回転だけなら k = |cos| + |sin|·max(W/H, H/W) と同じ。
 */
export const coverScale = (theta: number, W: number, H: number, dx = 0, dy = 0): number => {
  const cx = W / 2, cy = H / 2;
  if (!(cx > 0 && cy > 0)) return 1;
  const c = Math.cos(theta), s = Math.sin(theta);
  const ac = Math.abs(c), as = Math.abs(s);
  const sx = c * dx + s * dy, sy = -s * dx + c * dy; // R⁻¹·d
  const kx = (cx * ac + cy * as + Math.abs(sx)) / cx;
  const ky = (cx * as + cy * ac + Math.abs(sy)) / cy;
  return Math.max(1, kx, ky);
};
/** 画面の点 (x,y) を後掛けの変換で写す。 */
export const mapPost = (p: CamPost, W: number, H: number, x: number, y: number): { x: number; y: number } => {
  const cx = W / 2, cy = H / 2, c = Math.cos(p.theta), s = Math.sin(p.theta);
  const rx = x - cx, ry = y - cy;
  return { x: cx + p.k * (c * rx - s * ry) + p.dx, y: cy + p.k * (s * rx + c * ry) + p.dy };
};
/**
 * 寄りを黒い角が出ない所まで引き上げた変換。slackX=横に元の画面の外まで描いてある幅(画面px。文脈ズームの引きの余白
 * (z/ZOOM_MIN_ABS − 1)×画面半分=本編のボス寄せと同じ予算)。横のずらしはそのぶんを差し引いて覆いを測る。
 */
export const withCover = (p: CamPost, W: number, H: number, slackX = 0): CamPost => {
  const dxEx = Math.sign(p.dx) * Math.max(0, Math.abs(p.dx) - Math.max(0, slackX));
  return { ...p, k: Math.max(p.k, coverScale(p.theta, W, H, dxEx, p.dy)) };
};
/**
 * 容器(scale=z・position=(px,py)・回転 0)に後掛けを合成した値。Pixi の容器は global = pos + R(θ)·(scale·x)。
 * 後掛け g' = c + k·R(g − c) + d に g = p + z·x を入れると pos' = c + d + k·R(p − c)、scale' = k·z、rotation = θ。
 */
export const composeContainer = (p: CamPost, W: number, H: number, z: number, px: number, py: number): { scale: number; rotation: number; x: number; y: number } => {
  const q = mapPost(p, W, H, px, py);
  return { scale: p.k * z, rotation: p.theta, x: q.x, y: q.y };
};
/** 安全な矩形(縁から inset 内側)に入っているか。 */
const inSafe = (x: number, y: number, W: number, H: number, inset: number, m: number): boolean =>
  x - m >= inset && x + m <= W - inset && y - m >= inset && y + m <= H - inset;
/**
 * 演出の強さ t(0..1)を、守る点(自機・相手・予告の代わりの点)が安全な矩形の中に残る最大へ下げる。
 * t=0(演出なし)の時点で既に外にある点は守れない=数に入れない(悪化させないだけでは見せ場が全部消えるため)。
 * build(t) は強さ t の後掛け(黒い角の引き上げ込み)を返す。
 */
export const fitStrength = (
  points: readonly { x: number; y: number }[], W: number, H: number, build: (t: number) => CamPost,
  insetFrac: number = BATTLE_CAM.safeInsetFrac, marginPx: number = BATTLE_CAM.safeMarginPx,
): number => {
  const inset = Math.min(W, H) * insetFrac;
  const p0 = build(0);
  const guard = points.filter(pt => { const q = mapPost(p0, W, H, pt.x, pt.y); return inSafe(q.x, q.y, W, H, inset, marginPx); });
  if (guard.length === 0) return 1;
  const ok = (t: number): boolean => {
    const p = build(t);
    for (const pt of guard) { const q = mapPost(p, W, H, pt.x, pt.y); if (!inSafe(q.x, q.y, W, H, inset, marginPx)) return false; }
    return true;
  };
  if (ok(1)) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
};

/**
 * 見せ場+傾き+漂いを1つの後掛けにまとめる(強さ t は見せ場と傾きだけに掛かる。漂いは小さいので常に出す)。
 * theta=満の強さでの回転(rad)。本編は常に 0(傾きは実験室だけ)。
 * ずらしは予算の中に収める: 横=寄りの余り (k−1)×画面半分 + 引きの余白 slackX / 縦=寄りの余り (k−1)×画面半分だけ
 * (縦は地平線の上が別の層=ずらすと継ぎ目が動く・CLAUDE.md「Y方向の5つ」)。回転のぶんだけ最後に寄りを引き上げる。
 */
export const buildCamPost = (args: {
  W: number; H: number;
  drift: { k: number; dx: number };
  show: number;               // showcaseEnv × (1 − 抑え)
  enemyX: number; enemyY: number; // 相手の画面座標(後掛け前)
  theta: number;              // 満の強さでの回転(rad・本編は 0)
  t: number;
  slackX?: number;
  /** 地平線(画面固定の遠景と世界の継ぎ目)の画面Y。与えた時は、後掛けで地平線が等倍の位置より下へ下がらないよう縦のずらしを抑える。 */
  horizonY?: number;
}): CamPost => {
  const { W, H, drift, t } = args;
  const slackX = Math.max(0, args.slackX ?? 0);
  const sh = args.show * t;
  const k = drift.k * (1 + BATTLE_CAM.showZoom * sh);
  const bx = (k - 1) * W / 2 + slackX, by = Math.max(0, (k - 1) * H / 2);
  const dxWant = drift.dx - BATTLE_CAM.showPanFrac * sh * k * (args.enemyX - W / 2);
  const dyWant = -BATTLE_CAM.showPanFrac * sh * k * (args.enemyY - H / 2);
  const dx = Math.max(-bx, Math.min(bx, dxWant));
  // 地平線より上は画面固定の遠景=世界を下へずらすと遠景の手前の崖が地平の帯の上に覗く(帯の切れ目)。
  // 中央支点の寄りで地平線が上がる分 (k−1)×(H/2 − horizonY) までしか下へずらさない=地平線は等倍の位置より下がらない。
  const dyDownMax = args.horizonY != null ? Math.max(0, (k - 1) * (H / 2 - args.horizonY)) : by;
  const dy = Math.max(-by, Math.min(by, dyDownMax, dyWant));
  const theta = args.theta * t;
  return withCover({ k, theta, dx, dy }, W, H, slackX);
};

// ---- 合図の判定(utils/battleCameraTick が使う) -------------------------------------------------------------
/** 前フレームの州(`bossState|aiPhase`)から、溜めの州へ「入った」か。 */
export const enteredBigWindup = (prevPhase: string, bossState: string | undefined, aiPhase: string | undefined): boolean => {
  const phase = (bossState ?? '') + '|' + (aiPhase ?? '');
  if (phase === prevPhase) return false;
  return (isBigWindupPhase(bossState) && !prevPhase.startsWith((bossState ?? '') + '|'))
    || (isBigWindupPhase(aiPhase) && !prevPhase.endsWith('|' + (aiPhase ?? '')));
};

// ---- 本編で出さない所 --------------------------------------------------------------------------------------
export interface BattleCamScene {
  farBackdrop: string | null | undefined;
  corridorMode: boolean;
  exStage: boolean;
  stageTheme: string | null | undefined;
  rhythmActive: boolean;
  dpsSim: boolean;
  /** 登場(ヘリの降下)の最中。 */
  introActive: boolean;
}
/**
 * 戦闘カメラ(A/B/D)を出さない場面。寄り演目が「押し込みだけ」になる場面(pixiScene の cinePushOnly と同じ:
 * 訓練/エンディング/通路(洋館・研究所の廊下)/EX/研究所)+リズム(ダンス)・DPS部屋(倍率固定)・登場の降下。
 * アテンション/自分の寄り演出の最中は別(pixi/battleCamRig が引っ込める)。
 */
export const battleCamExcluded = (s: BattleCamScene): boolean =>
  s.farBackdrop === 'tutorial' || s.farBackdrop === 'ending' || s.corridorMode || s.exStage || s.stageTheme === 'lab'
  || s.rhythmActive || s.dpsSim || s.introActive;
/** 登場の降下中か(pixiScene の introActive と同じ式)。 */
export const introActiveAt = (introUntil: number, now: number): boolean => introUntil === -1 || (introUntil > 0 && now < introUntil);
/** 漂いを出したいか(戦闘中・自分の寄り演出/アテンションの外・走りの引きが始まっていない・出さない場面の外)。 */
export const driftWanted = (combat: boolean, hold: boolean, runPulling: boolean, excluded: boolean): boolean =>
  combat && !hold && !runPulling && !excluded;
