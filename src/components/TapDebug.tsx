import React, { useEffect, useState } from 'react';

// 調査用(社長報告2026-12-02「横持ちの戻るが反応しない」・模擬環境では再現しない)。URL に ?tapdebug=1 を付けた時だけ出る。
// 指が触れた所に印を出し、その指の合図(押す/離す/クリック)を受け取った部品と、途中で止められたかを画面の左下に並べる。
// 見るだけ=合図には何もしない(passive・capture で覗くだけ)。印と一覧は pointer-events:none=下の操作を奪わない。

const ON = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tapdebug') === '1';

const describe = (el: EventTarget | null): string => {
  if (!(el instanceof Element)) return String(el);
  const cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
  const txt = (el.textContent || '').trim().slice(0, 8);
  return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${txt ? `「${txt}」` : ''}`;
};

const TapDebug: React.FC = () => {
  const [lines, setLines] = useState<string[]>([]);
  const [dot, setDot] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!ON) return;
    const t0 = performance.now();
    const push = (s: string) => setLines(prev => [...prev.slice(-11), `${Math.round(performance.now() - t0) % 100000} ${s}`]);
    const types = ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'click'] as const;
    const onEv = (e: Event) => {
      let x = 0, y = 0;
      if (e instanceof TouchEvent) { const t = e.changedTouches[0]; if (t) { x = t.clientX; y = t.clientY; } }
      else if (e instanceof MouseEvent) { x = e.clientX; y = e.clientY; }
      if (e.type === 'touchstart' || e.type === 'pointerdown') setDot({ x, y });
      const top = document.elementFromPoint(x, y);
      // 後ろの処理が止めたかは、同じ合図の最後(bubble の window)で見る。
      window.setTimeout(() => {
        push(`${e.type} ${Math.round(x)},${Math.round(y)} 的=${describe(e.target)} 上=${describe(top)}${e.defaultPrevented ? ' 止' : ''}`);
      }, 0);
    };
    types.forEach(t => window.addEventListener(t, onEv, { capture: true, passive: true }));
    push(`窓 ${window.innerWidth}x${window.innerHeight} 画面 ${window.screen.width}x${window.screen.height} dpr ${window.devicePixelRatio}`);
    return () => types.forEach(t => window.removeEventListener(t, onEv, { capture: true }));
  }, []);
  if (!ON) return null;
  return (
    <>
      {dot && (
        <div style={{ position: 'fixed', left: dot.x - 9, top: dot.y - 9, width: 18, height: 18, borderRadius: 9, border: '2px solid #0f0', pointerEvents: 'none', zIndex: 2147483647 }} />
      )}
      <div style={{ position: 'fixed', left: 4, bottom: 4, maxWidth: '70vw', padding: '4px 6px', background: 'rgba(0,0,0,0.78)', color: '#9f9', font: '10px/1.35 monospace', whiteSpace: 'pre-wrap', pointerEvents: 'none', zIndex: 2147483647 }}>
        {lines.join('\n')}
      </div>
    </>
  );
};

export default TapDebug;
