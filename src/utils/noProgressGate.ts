// 「進行を残さない出撃か」(練習・ボステスト・ボスメーカー・ベンチ・DPSシミュ)の判定を、依存の無い所から読むための葉。
// 判定そのものは utils/bossPractice.ts の isNoProgressRun(起動時にここへ登録する)。
// bossPractice をそのまま import すると bossPractice → config/bossHealth → data/fixedGuardians → utils/playerTraits → bossPractice の
// 循環import になる(v0.25.6061 で playerTraits が読み始めて CI の循環チェックが赤になった)ので、playerTraits はこちらを読む。
// 登録前(bossPractice がまだ読まれていない)は false=本編の扱い。

let checker: () => boolean = () => false;
/** bossPractice が起動時に1回だけ呼ぶ。 */
export const registerNoProgressChecker = (fn: () => boolean): void => { checker = fn; };
/** 進行を1つも残してはいけない出撃か(中身は bossPractice.isNoProgressRun)。 */
export const isNoProgressRunGate = (): boolean => checker();
