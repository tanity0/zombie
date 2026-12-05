import { useEffect, useRef } from 'react';
import { useGameStore } from '../store/gameStore';
import { lowHpTier, lowHpBeatShape, LOW_HP_BEAT_KEYS, HEARTBEAT_SAMPLE_MS } from '../utils/lowHpPulse';
import { LOW_HP_DESAT_FRAC, lowHpHeartRate } from '../utils/hitFeel';
import { getHeartbeatSampleMs } from '../audio/audioManager';

// ?lowhp=0 診断トグル(既存): DOM移行後もこのフラグで完全OFFにできる。
const LOW_HP_DISABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('lowhp') === '0';

// 拍の形の不透明度の底と山(LOW_HP_BEAT_KEYS の最小・最大=今までの CSS の鼓動と同じ濃さの幅)。
const BEAT_LO = Math.min(...LOW_HP_BEAT_KEYS.map(k => k.o));
const BEAT_HI = Math.max(...LOW_HP_BEAT_KEYS.map(k => k.o));

/** 心音が鳴る体力(割合)。useGameLoop の HEARTBEAT_HP_FRAC と同じ 25%(手触りの低体力の色抜けと同じ境目)。 */
const HEART_FRAC = LOW_HP_DESAT_FRAC;

const hpFracOf = (health: number, maxHealth: number): number => (maxHealth > 0 ? health / maxHealth : 0);
/** 赤い縁を出すか: 心音が鳴る体力(25%以下)か、今までの瀕死(HP20以下)。 */
const shownOf = (health: number, maxHealth: number): boolean =>
  health > 0 && (lowHpTier(health) > 0 || hpFracOf(health, maxHealth) <= HEART_FRAC);
/** 縁の濃さの係数: 今までの瀕死(HP20以下)は 1。25%で鳴り始めた所は 0.5 から始まり、0%へ向けて 1 まで濃くなる。 */
const strengthOf = (health: number, maxHealth: number): number => {
  if (lowHpTier(health) > 0) return 1;
  const t = 1 - Math.min(1, Math.max(0, hpFracOf(health, maxHealth)) / HEART_FRAC);
  return 0.5 + 0.5 * t;
};

// 瀕死の赤ビネット(DOM/CSS・実機の塗り律速を避けるため Pixi ではなく DOM=v0.25.1560)。
// ★社長指示2026-12-03「心拍に合わせて赤く脈打たせて」: 脈を**心音の実際の再生位置**(audioManager.getHeartbeatSampleMs)から出す
//   =音の「ドクン」と画面の赤が同じ瞬間に打つ。拍の形は今までと同じ LOW_HP_BEAT_KEYS(二拍・休止)。音が鳴っていない時(消音・一時停止)は
//   体力の割合の心拍の速さ(lowHpHeartRate)で時計から打つ。赤い縁は心音が鳴る体力(25%以下)から出す(旧: HP20以下だけ)。
// React の再描画は「出す/出さない」が変わった時だけ。濃さは rAF で style.opacity を直接書く(CLAUDE.md 再レンダ規律)。
export const LowHpVignette = () => {
  const shown = useGameStore(s => shownOf(s.player.health, s.player.maxHealth));
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (LOW_HP_DISABLED || !shown) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = ref.current;
      if (!el) return;
      const p = useGameStore.getState().player;
      const k = strengthOf(p.health, p.maxHealth);
      let ms = getHeartbeatSampleMs();
      if (ms === null) ms = (performance.now() * lowHpHeartRate(hpFracOf(p.health, p.maxHealth))) % HEARTBEAT_SAMPLE_MS;
      const o = (BEAT_LO + (BEAT_HI - BEAT_LO) * lowHpBeatShape(ms)) * k;
      el.style.opacity = o.toFixed(3);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [shown]);
  if (LOW_HP_DISABLED || !shown) return null;
  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{
        background:
          'radial-gradient(ellipse at center, rgba(120,0,0,0) 24%, rgba(150,0,0,0.55) 54%, rgba(200,0,0,1.0) 100%)',
        opacity: BEAT_LO,
        willChange: 'opacity',
      }}
    />
  );
};
