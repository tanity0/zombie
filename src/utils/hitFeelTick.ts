// 手触り(本編・utils/hitFeel.ts)の毎フレームの仕事(useGameLoop から1行で呼ぶ)。
//  ・敵の当たり/とどめを「観測」し(敵の lastHit / 死の変化を前フレームと比べる)、印(hitFeelRuntime.markPrimaryHit)のある当たりだけを
//    段へ分けて、全体停止(重い 100ms / とどめ 150ms+小さなパンチズーム)と先行ダックを出す。既存の止め・ズームは触らない(長い方/強い方が勝つ)。
//  ・判定・ダメージ・押しの距離は1つも変えない(足すのは全体停止・ズーム・曲の音量だけ)。
//  ・手触り実験室の間は何もしない(実験室は utils/feelLabTick が軽い当たりまで含めた自前の段を出す)。
import { useGameStore } from '../store/gameStore';
import { duckBgmForHit } from '../audio/audioManager';
import {
  classifyMainHit, mainHitRank, mainHitstopMs, mainStopKind, mainWantsDuck, hitFeelClassOf,
  HIT_FEEL_FINISH_PUNCH, HIT_FEEL_DUCK, type MainHitKind, type HitFeelClass,
} from './hitFeel';
import { primaryHitMarks } from './hitFeelRuntime';
import { isFeelLabRun } from './bossPractice';

interface Seen { lastHit: number; dead: boolean; maxHp: number; cls: HitFeelClass; x: number; y: number }
const seen = new Map<string, Seen>();
const present = new Set<string>();
let lastHeavyStopAt = -Infinity;
let lastDuckAt = -Infinity;
let lastGameTime = -Infinity;
/** 印の寿命(この間に観測されなかった印は捨てる=古い印が後の別の当たりに付かない)。 */
const MARK_TTL_MS = 400;

/** ランの切り替えで観測を空にする(印・被弾・梯子は store の resetGame が resetHitFeelRuntime で空にする)。 */
const resetHitFeelTick = (): void => {
  seen.clear();
  lastHeavyStopAt = lastDuckAt = -Infinity;
};

export const hitFeelTick = (gameTime: number): void => {
  if (isFeelLabRun()) { if (seen.size) seen.clear(); primaryHitMarks.clear(); return; }
  // 新しいラン(ゲーム時計が巻き戻った)=前のランの観測を捨てる(敵の id が再利用されても前の lastHit と比べない)。
  if (gameTime < lastGameTime) resetHitFeelTick();
  lastGameTime = gameTime;
  const now = Date.now();
  const st = useGameStore.getState();
  let best: { kind: MainHitKind; x: number; y: number } | null = null;
  // 全体停止に使う段(銃の重い当たりは外す=mainStopKind)。ダック・ズームは best のまま。
  let stopKind: MainHitKind = 'none';
  let counter = false;
  present.clear();
  for (const e of st.enemies) {
    present.add(e.id);
    const dead = e.health <= 0 || e.corpseUntil !== undefined;
    const prev = seen.get(e.id);
    const ex = e.x + e.width / 2, ey = e.y + e.height / 2;
    if (prev) {
      const newHit = e.lastHit > prev.lastHit && (e.lastHitDmg ?? 0) > 0;
      const killed = dead && !prev.dead;
      const mark = (newHit || killed) ? primaryHitMarks.get(e.id) : undefined;
      if (mark) {
        primaryHitMarks.delete(e.id);
        if (mark.counter) counter = true;
        const kind = classifyMainHit({ dmg: e.lastHitDmg ?? 0, maxHp: e.maxHealth, killed, cls: prev.cls, counter: mark.counter });
        if (kind !== 'none' && (!best || mainHitRank(kind) > mainHitRank(best.kind))) best = { kind, x: ex, y: ey };
        const sk = mainStopKind(kind, mark.gun);
        if (mainHitRank(sk) > mainHitRank(stopKind)) stopKind = sk;
      }
    }
    seen.set(e.id, { lastHit: e.lastHit, dead, maxHp: e.maxHealth, cls: prev?.cls ?? hitFeelClassOf(e), x: ex, y: ey });
  }
  // 印のある敵が配列から消えた(倒れて即座に片付けられた)=とどめとして扱う。
  if (seen.size > present.size) {
    for (const [id, s] of seen) {
      if (present.has(id)) continue;
      const mark = primaryHitMarks.get(id);
      if (mark && !s.dead) {
        if (mark.counter) counter = true;
        const kind = classifyMainHit({ dmg: 0, maxHp: s.maxHp, killed: true, cls: s.cls, counter: mark.counter });
        if (kind !== 'none' && (!best || mainHitRank(kind) > mainHitRank(best.kind))) best = { kind, x: s.x, y: s.y };
        const sk = mainStopKind(kind, mark.gun);
        if (mainHitRank(sk) > mainHitRank(stopKind)) stopKind = sk;
      }
      seen.delete(id);
      primaryHitMarks.delete(id);
    }
  }
  if (primaryHitMarks.size) for (const [id, m] of primaryHitMarks) if (now - m.at > MARK_TTL_MS) primaryHitMarks.delete(id);

  {
    const stopMs = mainHitstopMs(stopKind, now, lastHeavyStopAt);
    if (stopMs > 0) {
      st.triggerHitstop(stopMs); // 既存の止めと重なったら長い方(triggerHitstop が max を取る)
      if (stopKind === 'heavy') lastHeavyStopAt = now;
    }
  }
  if (best) {
    if (best.kind === 'finisher') st.triggerZoom(HIT_FEEL_FINISH_PUNCH.mag, HIT_FEEL_FINISH_PUNCH.ms, HIT_FEEL_FINISH_PUNCH.holdMs, best.x, best.y);
  }
  if (mainWantsDuck(best?.kind ?? 'none', counter, now, lastDuckAt)) {
    lastDuckAt = now;
    duckBgmForHit(HIT_FEEL_DUCK.depth, HIT_FEEL_DUCK.attackMs, HIT_FEEL_DUCK.holdMs, HIT_FEEL_DUCK.releaseMs);
  }
};
