// 入力機器の判定(research/PC_SUPPORT.md)。ゲーム中の操作層(仮想スティック/マウス)と縦持ちガードはここを読む。
// ※ベンチの重い段の除外(BenchmarkOverlay)・音の初回ミュート(audioManager)・描画の解像度上限(PixiStage)は
//   それぞれ別の意図の判定を持っている(ここを読まない=別物)。
import { useSyncExternalStore } from 'react';

const hasTouchScreen = (): boolean =>
  typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
const hasFinePointer = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: fine)').matches;

/**
 * タッチが主の端末か(=横持ちは「縦にしてください」で止める)。
 * タッチ画面があっても、マウス/トラックパッド(細かく指せるポインタ)があれば PC として扱う
 * (タッチ対応ノートPCが横長ウィンドウで全面ブロックされ、マウス操作も使えなかった=PC版対応の調査で判明)。
 */
export const isTouchPrimary = (): boolean => hasTouchScreen() && !hasFinePointer();

/**
 * 横持ちを止めるか(research/PC_SUPPORT.md §13・社長「はい」2026-10-03=タブレットだけ横持ちを開ける)。
 * 止めるのは「タッチが主」かつ「画面の短い辺が600未満=スマホ」の時だけ。タブレット(iPad mini の短い辺744〜)は横でも遊べる。
 * スマホは従来どおり止める(短い辺 360〜430)。マウス/トラックパッドのある端末は従来どおり止めない。
 */
export const TABLET_MIN_SHORT_SIDE = 600;
// ★折りたたみ端末(社長実機2026-12-02): 開いた画面は四角に近いのに、Safari は短い辺を 466(画面 466×678)と伝える=
//   短い辺だけで見るとスマホ扱いで横持ちが止まっていた(同じ端末の Chrome は止まらない)。スマホは細長い(短い辺÷長い辺が
//   16:9 で 0.5625・それより細長い機種ばかり)ので、四角に近い(0.6 以上)画面は短い辺が小さくても止めない。
export const PHONE_MAX_ASPECT = 0.6;
// ★折りたたみ(社長実機2026-12-04・v0.25.6041 の後もまだ出た): 開いた状態でも screen が細長い値を伝える端末がある。
//   窓(innerWidth/innerHeight)の比も見て、**画面か窓のどちらかが四角に近ければ止めない**。スマホの横持ちは窓も細長い(0.46 前後)。
const squarish = (shortSide?: number, longSide?: number): boolean =>
  shortSide !== undefined && longSide !== undefined && longSide > 0 && shortSide / longSide >= PHONE_MAX_ASPECT;
export const blocksLandscape = (
  touchPrimary: boolean, screenShortSide: number, screenLongSide?: number,
  windowShortSide?: number, windowLongSide?: number,
): boolean =>
  touchPrimary && screenShortSide < TABLET_MIN_SHORT_SIDE
  && !squarish(screenShortSide, screenLongSide)
  && !squarish(windowShortSide, windowLongSide);
export const isLandscapeBlocked = (): boolean => {
  if (typeof window === 'undefined') return false;
  const sw = window.screen?.width ?? 0, sh = window.screen?.height ?? 0;
  const ww = window.innerWidth ?? 0, wh = window.innerHeight ?? 0;
  return blocksLandscape(isTouchPrimary(), Math.min(sw, sh), Math.max(sw, sh), Math.min(ww, wh), Math.max(ww, wh));
};
/** 切り分け用(OrientationGuard の最下行に出す): 判定に使った値。 */
export const landscapeGuardDiag = (): string => {
  if (typeof window === 'undefined') return '';
  const o = window.screen?.orientation?.type ?? '-';
  return `touch=${isTouchPrimary() ? 1 : 0} screen=${window.screen?.width ?? 0}x${window.screen?.height ?? 0} window=${window.innerWidth}x${window.innerHeight} orient=${o}`;
};

// ---- いま使っている操作の種類(タッチ/マウス) ----
// タッチとマウスの両方がある端末(Surface・タブレット+マウス等)は、**最後に触れた入力**で操作層を切り替える
// (設計監査 A-1: 片方に決め打つと、キーボードの無い構成で移動手段がゼロになる)。片方しか無い端末は固定。
export type PointerKind = 'touch' | 'mouse';
let kind: PointerKind = isTouchPrimary() ? 'touch' : 'mouse'; // 両方ある端末はマウスから始め、指で触れたら指へ
const subs = new Set<() => void>();
const setKind = (k: PointerKind) => { if (k !== kind) { kind = k; subs.forEach(f => f()); } };
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e: PointerEvent) => {
    if (!hasTouchScreen()) return; // タッチ画面の無いPCは常にマウス
    setKind(e.pointerType === 'mouse' ? 'mouse' : 'touch'); // touch / pen は指と同じ扱い
  }, { capture: true, passive: true });
  if (typeof window.matchMedia === 'function') {
    // マウスの抜き差し: マウスが無くなったら指へ戻す(有る時は次に触れた入力で決まる)。
    window.matchMedia('(any-pointer: fine)').addEventListener?.('change', () => { if (isTouchPrimary()) setKind('touch'); });
  }
}
export const currentPointerKind = (): PointerKind => kind;
/** React から読む(切り替わった時だけ再描画)。 */
export const usePointerKind = (): PointerKind =>
  useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb); }; }, () => kind, () => 'mouse');

// ---- 画面の言葉に使う「いま手にある物」(タッチ/マウス・キー/パッド)(research/PC_SUPPORT.md §11-6)----
// 操作層の切り替え(上の PointerKind)とは別。パッドで遊んでいる間だけ 'pad'(utils/gamepad が立てる)、マウス/キーに触れたら戻る。
export type PlayDevice = 'touch' | 'mouse' | 'pad';
let padActive = false;
export type PadKind = 'xbox' | 'ps' | 'nin'; // navMap の PadFamily と同じ値(ここは import を増やさないため文字列で持つ)
let padKind: PadKind = 'xbox'; // いま触っているパッドの系統(ゲーム中のボタン札の表記・research/PC_SUPPORT.md §14)
let keySeen = false; // 最後の指(タッチ/ペン)の後に本物のキーが押されたか(タブレット+キーボードにも札を出す・§14-1)
const devSubs = new Set<() => void>();
const notifyDev = () => devSubs.forEach(f => f());
export const setPadActive = (on: boolean, family?: PadKind): void => {
  const next = on && family !== undefined ? family : padKind;
  if (on !== padActive || next !== padKind) { padActive = on; padKind = next; notifyDev(); }
};
const setKeySeen = (v: boolean): void => { if (v !== keySeen) { keySeen = v; notifyDev(); } };
subs.add(notifyDev); // タッチ⇔マウスが切り替わった時も言葉を描き直す
if (typeof window !== 'undefined') {
  const off = () => setPadActive(false);
  window.addEventListener('mousemove', off, { passive: true });
  window.addEventListener('pointerdown', (e: PointerEvent) => { off(); if (e.pointerType !== 'mouse') setKeySeen(false); }, { capture: true, passive: true });
  window.addEventListener('keydown', (e: KeyboardEvent) => { if (e.isTrusted) { off(); setKeySeen(true); } }, { capture: true });
}
export const isPadActive = (): boolean => padActive;
export const currentPadKind = (): PadKind => padKind;
export const isKeySeen = (): boolean => keySeen;
/** 機器の言葉(パッド/PS/キー/タッチ⇔マウス)が変わった時だけ呼ばれる購読。 */
export const subscribePlayDevice = (cb: () => void): (() => void) => { devSubs.add(cb); return () => { devSubs.delete(cb); }; };
export const currentPlayDevice = (): PlayDevice => (padActive ? 'pad' : kind);
export const usePlayDevice = (): PlayDevice =>
  useSyncExternalStore(subscribePlayDevice, currentPlayDevice, () => 'mouse');
