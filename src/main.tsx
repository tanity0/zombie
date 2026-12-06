// ゲーム本編のエントリ。**ボスメーカーは import しない**(BOSS_MAKER.md §19-5)。
// `App` に `playingOverlay` を渡さないので、道具のコードはこのバンドルから木ごと落ちる。
// 道具の入口は `bossmaker.html` → `src/tools/bossmaker/main.tsx`。
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { bootstrapRuntime, fontsReady } from './bootstrap';
import { installGlobalErrorBeacon } from './utils/errorBeacon';
import { loadPrevBeat } from './utils/crashWatch';
import { installTextureCensus } from './pixi/textureCensus';

installGlobalErrorBeacon(); // 捕まえていない例外も左下へ赤字で出す(v0.25.4347)
// ★前回の最後の状態は**起動時に1回だけ**読む(v0.25.4351)。Game のマウント時に読むと、
// 同じセッションで2戦目に入った時に**自分がさっき書いた記録**を「前回」として読んでしまう。
loadPrevBeat();
installTextureCensus(); // 「前回最後」の txo(生きている Texture オブジェクトの数)。素材を読む前に入れる
bootstrapRuntime();

// 同梱書体が揃ってから最初の描画(上限 2.5 秒・bootstrap.ts 参照)。書体が後から差し替わる瞬間を画面に出さないため。
// ★DPSシミュレーションモード(開発用・research/DPS_SIM_PLAN.md「入口」)。`?dpssim=1` の読込だけ道具の画面を出す。
// 道具のコードは動的 import=本編のバンドルには入らない(ボスメーカーを本編から切り離したのと同じ考え方)。
const DPS_SIM_ENTRY = new URLSearchParams(window.location.search).get('dpssim') === '1';
void fontsReady.then(() => {
  if (DPS_SIM_ENTRY) {
    void import('./tools/dpssim/DpsSimRoot').then(({ mountDpsSim }) => mountDpsSim(document.getElementById('root')!));
    return;
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
});
