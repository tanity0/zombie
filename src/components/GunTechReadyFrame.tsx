// ★武器の技の溜まり(research/WEAPON_TECHNIQUES.md §1・§1b)を銃の枠に重ねて描く。
// 溜まっている間は枠が黄色(四隅に L 字)・待ちの間は枠が暗い。溜まった瞬間に一度だけ枠ごとポップし(1.0→1.25→0.95→1.0・区間ごとに加減速)、
// 光が枠に沿って1周走り、小さなカチッが鳴る。
// 待ちの間は武器のアイコンが薄く(α0.4)なり、残り時間に応じて下から濃い部分がせり上がる(10秒で全部濃く=満ちた瞬間に黄色の枠へつながる)。
// ★配置を動かさない重ね描き(absolute・pointer-events なし・ポップは transform だけ)=スマホの配置は1pxも動かない。
// ★購読は「この銃の技が溜まっているか」の真偽値だけ(毎フレーム再描画しない)。出撃開始は溜まった状態でポップ無し。
import React, { useEffect, useRef } from 'react';
import { useGameStore } from '../store/gameStore';
import { gunTechUsable, gunTechCdReady, gunTechNoCooldown, gunTechCooldownMs } from '../utils/weaponTechniques';
import { WT_HUD_POP_SCALE } from '../data/weaponTechniques';
import { playSfx } from '../audio/audioManager';

/** ポップの区間(ms): 上り(減速)→ 0.95 へ沈む → 1.0 へ戻る。 */
const POP_UP_MS = 100;
const POP_DIP_MS = 130;
const POP_SETTLE_MS = 120;
const POP_TOTAL_MS = POP_UP_MS + POP_DIP_MS + POP_SETTLE_MS;
/** 光が枠を1周する長さ。 */
const RUN_MS = 350;
/** 待ちの間のアイコンの薄さ(まだ満ちていない上の部分)。 */
const WAIT_ICON_ALPHA = 0.4;
/** 待ちの間のアイコンの塗り(下から p% が濃い)。mask は transform と同じく配置を動かさない。 */
const setIconFill = (icon: HTMLElement | null, pct: number | null): void => {
  if (!icon) return;
  const v = pct === null ? '' : `linear-gradient(to top, #000 ${pct}%, rgba(0,0,0,${WAIT_ICON_ALPHA}) ${pct}%)`;
  icon.style.webkitMaskImage = v;
  icon.style.maskImage = v;
};
/** 同じ瞬間に2つの枠が溜まってもカチッは1回。 */
let lastClickAt = 0;

const YELLOW = 'rgba(250,204,21,0.95)';
const CORNER = 'rgba(254,240,138,1)';
const cornerStyle = (pos: React.CSSProperties, sides: ('Top' | 'Bottom' | 'Left' | 'Right')[]): React.CSSProperties => {
  const st: React.CSSProperties = { position: 'absolute', width: 8, height: 8, ...pos };
  for (const sd of sides) (st as Record<string, unknown>)[`border${sd}`] = `3px solid ${CORNER}`;
  return st;
};

const GunTechReadyFrame: React.FC<{ gunKey: string | undefined }> = ({ gunKey }) => {
  // 技が無い(未解放・まだ出ない技)=null。あれば溜まっているか。
  const ready = useGameStore(s => {
    const t = gunKey ? gunTechUsable(s.player, gunKey) : null;
    if (!gunKey || !t) return null;
    if (gunTechNoCooldown(t)) return true; // 待ちを使わない技(高速スキャン)=常に溜まった枠
    return gunTechCdReady(s.player.gunTechReadyAt, gunKey, s.gameTime);
  });
  const ref = useRef<HTMLSpanElement>(null);
  const runRef = useRef<HTMLSpanElement>(null);
  const prev = useRef<boolean | null>(ready);
  // 待ちの間: アイコン(銃の枠の最初の子=GameHUD の img/絵文字)を下から満たす。毎フレーム React は描かない(rAF が style を直に書く)。
  useEffect(() => {
    if (ready !== false || !gunKey) return;
    const icon = (ref.current?.parentElement?.firstElementChild as HTMLElement | null) ?? null;
    if (!icon || icon === ref.current) return;
    let raf = 0;
    let last = -1;
    const loop = () => {
      const st = useGameStore.getState();
      const readyAt = st.player.gunTechReadyAt?.[gunKey] ?? st.gameTime;
      const frac = 1 - Math.max(0, Math.min(1, (readyAt - st.gameTime) / gunTechCooldownMs(gunTechUsable(st.player, gunKey)))); // 技ごとの待ち(溜め斬り=1秒)
      const pct = Math.round(frac * 200) / 2; // 0.5% 刻み(変わった時だけ書く)
      if (pct !== last) { last = pct; setIconFill(icon, pct); }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => { cancelAnimationFrame(raf); setIconFill(icon, null); };
  }, [ready, gunKey]);
  useEffect(() => {
    const was = prev.current;
    prev.current = ready;
    // 待ち→溜まった の瞬間だけ(出撃開始・初めて描いた時は出さない)。
    if (was === false && ready === true) {
      const host = ref.current?.parentElement;
      host?.animate?.(
        [
          { transform: 'scale(1)', easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
          { transform: `scale(${WT_HUD_POP_SCALE})`, offset: POP_UP_MS / POP_TOTAL_MS, easing: 'cubic-bezier(0.45, 0, 0.55, 1)' },
          { transform: 'scale(0.95)', offset: (POP_UP_MS + POP_DIP_MS) / POP_TOTAL_MS, easing: 'cubic-bezier(0.25, 0.6, 0.4, 1)' },
          { transform: 'scale(1)' },
        ],
        { duration: POP_TOTAL_MS },
      );
      // 光が枠に沿って1周(左上→右上→右下→左下→左上・走り出しと止まりに加減速)。
      runRef.current?.animate?.(
        [
          { left: '0px', top: '0px', opacity: 0 },
          { left: 'calc(100% - 6px)', top: '0px', opacity: 1, offset: 0.25 },
          { left: 'calc(100% - 6px)', top: 'calc(100% - 6px)', opacity: 1, offset: 0.5 },
          { left: '0px', top: 'calc(100% - 6px)', opacity: 1, offset: 0.75 },
          { left: '0px', top: '0px', opacity: 0 },
        ],
        { duration: RUN_MS, easing: 'cubic-bezier(0.35, 0, 0.25, 1)' },
      );
      const now = Date.now();
      if (now - lastClickAt > 60) { lastClickAt = now; playSfx('reload', 0.6, 300); } // サブウェポンのチャージ通知と同じカチッ(小さめ)
    }
  }, [ready]);
  if (ready === null) return null;
  return (
    <span
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={ready
        ? { boxShadow: `inset 0 0 0 2px ${YELLOW}, 0 0 3px rgba(250,204,21,0.22)` }
        : { boxShadow: 'inset 0 0 0 2px rgba(0,0,0,0.55)' }}
    >
      {ready && (
        <>
          <span style={cornerStyle({ left: 0, top: 0 }, ['Top', 'Left'])} />
          <span style={cornerStyle({ right: 0, top: 0 }, ['Top', 'Right'])} />
          <span style={cornerStyle({ left: 0, bottom: 0 }, ['Bottom', 'Left'])} />
          <span style={cornerStyle({ right: 0, bottom: 0 }, ['Bottom', 'Right'])} />
        </>
      )}
      <span
        ref={runRef}
        style={{
          position: 'absolute', left: 0, top: 0, width: 6, height: 6, borderRadius: 9999, opacity: 0,
          background: 'rgba(255,250,220,1)', boxShadow: '0 0 6px 2px rgba(250,204,21,0.85)',
        }}
      />
    </span>
  );
};

export default GunTechReadyFrame;
