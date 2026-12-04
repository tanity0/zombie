// ★武器の技の溜まり(research/WEAPON_TECHNIQUES.md §1・§1b)を銃の枠に重ねて描く。
// 溜まっている間は枠が黄色・待ちの間は枠が暗い。溜まった瞬間に一度だけ枠ごとポップする(1.0→1.25→1.0・加減速)。
// ★配置を動かさない重ね描き(absolute・pointer-events なし・ポップは transform だけ)=スマホの配置は1pxも動かない。
// ★購読は「この銃の技が溜まっているか」の真偽値だけ(毎フレーム再描画しない)。出撃開始は溜まった状態でポップ無し。
import React, { useEffect, useRef } from 'react';
import { useGameStore } from '../store/gameStore';
import { gunTechUsable, gunTechCdReady } from '../utils/weaponTechniques';
import { WT_HUD_POP_MS, WT_HUD_POP_SCALE } from '../data/weaponTechniques';

const GunTechReadyFrame: React.FC<{ gunKey: string | undefined }> = ({ gunKey }) => {
  // 技が無い(未解放・まだ出ない技)=null。あれば溜まっているか。
  const ready = useGameStore(s => {
    if (!gunKey || !gunTechUsable(s.player, gunKey)) return null;
    return gunTechCdReady(s.player.gunTechReadyAt, gunKey, s.gameTime);
  });
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef<boolean | null>(ready);
  useEffect(() => {
    const was = prev.current;
    prev.current = ready;
    // 待ち→溜まった の瞬間だけ(出撃開始・初めて描いた時は出さない)。
    if (was === false && ready === true) {
      const host = ref.current?.parentElement;
      host?.animate?.(
        [{ transform: 'scale(1)' }, { transform: `scale(${WT_HUD_POP_SCALE})`, offset: 0.38 }, { transform: 'scale(1)' }],
        { duration: WT_HUD_POP_MS, easing: 'cubic-bezier(0.33, 0, 0.2, 1)' },
      );
    }
  }, [ready]);
  if (ready === null) return null;
  return (
    <span
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={ready
        ? { boxShadow: 'inset 0 0 0 2px rgba(250,204,21,0.95), 0 0 6px rgba(250,204,21,0.45)' }
        : { boxShadow: 'inset 0 0 0 2px rgba(0,0,0,0.55)' }}
    />
  );
};

export default GunTechReadyFrame;
