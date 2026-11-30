// DPSシミュレーションモード(開発用・research/DPS_SIM_PLAN.md)の画面。入口は `?dpssim=1`(main.tsx が動的 import)。
//
// ★開発用の道具であってプレイヤー向けではない=見た目に労力をかけない(読めれば良い・発注書「ではない」)。
//   ゲーム本体は App(bare)をそのまま描き、出撃は本編の startGame を通す(onExternalStart)。
//   この画面が持つのは「設定のフォーム」「計測の数字(0.5秒ごとに読む=毎フレーム再描画しない)」「ボスのボタン」「JSON の書き出し」だけ。
import { StrictMode, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../App';
import { CATALOG_GUN_KEYS, CATALOG_MELEE_KEYS } from '../../utils/weaponUtils';
import { SKILL_KEYS, SKILLS, MAX_EQUIPPED_SKILLS, skillMaxLevel, getStage } from '../../data/campaign';
import { EQUIPMENT } from '../../data/equipment';
import { PLAYER_UPGRADES, PLAYER_UPGRADE_MAX_LEVEL } from '../../data/playerUpgrades';
import { FIXED_GUARDIANS } from '../../data/fixedGuardians';
import { MASTERY_MAX_LEVEL } from '../../data/mastery';
import { DPS_SIM_EVENT_KINDS, type DpsSimEventKind } from '../../utils/dpsSimFlag';
import {
  DPS_SIM_STAGES, DPS_SIM_CLASSES, DPS_SIM_AREA_FIXED_STAGES, DPS_SIM_SUB_KEYS, DPS_SIM_SKILL_PRESETS, normalizeDpsSimConfig, applyGrowthPreset,
  dpsSimConfigFromGuardian, loadDpsSimLast, loadDpsSimPresets, saveDpsSimPreset, type DpsSimConfig,
} from '../../utils/dpsSimConfig';
import {
  registerDpsSimApp, startDpsSim, stopDpsSim, runDpsSim, spawnDpsSimBoss, dpsSimResultNow, dpsSimRunning, setDpsSimRunSpeed,
  dpsSimProbe, dpsSimMultCheck, dpsSimRankSpec, resolveDpsSimSites, DPS_SIM_BOSSES, DPS_SIM_NO_MOB_STAGES, type DpsSimResult,
} from '../../utils/dpsSim';
import { setDpsSimRenderSuspended } from '../../utils/dpsSimFlag';
import type { SkillKey, SubWeaponKey } from '../../types/game';

const EVENT_LABEL: Record<DpsSimEventKind, string> = {
  welcome: 'ウェルカム', gate: 'ゲート', arena: '囲い', rednight: '紅き夜', hunter: 'ハンター', bounty: '賞金首',
  castle: '城ボス/グレン', mutant: '徘徊の変異体', quest: 'クエスト',
};
const SUB_KEYS: readonly SubWeaponKey[] = DPS_SIM_SUB_KEYS; // 本編で持てるサブの全部(小烏丸・賢者の石も)

const box: CSSProperties = { position: 'fixed', inset: 0, zIndex: 20000, overflow: 'auto', background: 'rgba(10,12,16,0.96)', color: '#e5e7eb', fontSize: 13, padding: 12, fontFamily: 'monospace' };
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' };
const btn: CSSProperties = { padding: '6px 10px', background: '#374151', color: '#fff', border: '1px solid #6b7280', borderRadius: 4, fontSize: 13 };
const sel: CSSProperties = { background: '#111827', color: '#e5e7eb', border: '1px solid #4b5563', fontSize: 13, maxWidth: '100%' };

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginRight: 8 }}><span style={{ color: '#9ca3af' }}>{label}</span>{children}</label>
);
const Num = ({ v, on, min, max, step = 1 }: { v: number; on: (n: number) => void; min: number; max: number; step?: number }) => (
  <input type="number" value={v} min={min} max={max} step={step} style={{ ...sel, width: 64 }} onChange={e => on(Number(e.target.value))} />
);

const Setup = ({ initial, onStart }: { initial: DpsSimConfig; onStart: (c: DpsSimConfig, fast: boolean) => void }) => {
  const [c, setC] = useState<DpsSimConfig>(initial);
  const [presetName, setPresetName] = useState('');
  const [presets, setPresets] = useState(() => loadDpsSimPresets());
  const up = (patch: Partial<DpsSimConfig>) => setC(prev => normalizeDpsSimConfig({ ...prev, ...patch }));
  const areaFixed = DPS_SIM_AREA_FIXED_STAGES.includes(c.stageId);
  const equipBySlot = useMemo(() => {
    const out: Record<'body' | 'arms' | 'accessory', { id: string; name: string }[]> = { body: [], arms: [], accessory: [] };
    for (const d of Object.values(EQUIPMENT)) out[d.slot].push({ id: d.id, name: `${d.name}${d.special ? '(特殊)' : ` T${d.tier}`}` });
    return out;
  }, []);
  const subOn = (k: SubWeaponKey) => c.subs.find(s => s.key === k);
  const skillOn = (k: SkillKey) => c.skills.find(s => s.key === k);
  const skillCap = c.skillUncap ? 99 : MAX_EQUIPPED_SKILLS;
  return (
    <div style={box} data-dpssim="setup">
      <div style={{ fontSize: 15, fontWeight: 700 }}>DPSシミュレーション(開発用)</div>
      <div style={row}>
        <Field label="ステージ"><select style={sel} value={c.stageId} onChange={e => up({ stageId: e.target.value })}>
          {DPS_SIM_STAGES.map(s => <option key={s} value={s}>{s} {getStage(s)?.name ?? ''}</option>)}
        </select></Field>
        <Field label="区域"><select style={sel} value={c.area} disabled={areaFixed} onChange={e => up({ area: Number(e.target.value) })}>
          {[0, 1, 2, 3, 4].map(a => <option key={a} value={a}>{a}</option>)}
        </select>{areaFixed && <span style={{ color: '#f59e0b' }}>(このステージは無効)</span>}</Field>
        <Field label="ランク"><select style={sel} value={c.rank} disabled={c.rankAssess} onChange={e => up({ rank: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5, 6, 7].map(r => <option key={r} value={r}>{r}</option>)}
        </select></Field>
        <Field label="査定に任せる"><input type="checkbox" checked={c.rankAssess} onChange={e => up({ rankAssess: e.target.checked })} /></Field>
        <Field label="時刻T(分)"><Num v={c.strengthMin} min={0} max={15} step={0.5} on={n => up({ strengthMin: n })} /></Field>
      </div>
      <div style={row}>
        <Field label="クラス"><select style={sel} value={c.characterClass} onChange={e => up({ characterClass: e.target.value as DpsSimConfig['characterClass'] })}>
          {DPS_SIM_CLASSES.map(k => <option key={k} value={k}>{k}</option>)}
        </select></Field>
        <Field label="銃"><select style={sel} value={c.gunKey} onChange={e => up({ gunKey: e.target.value })}>
          {CATALOG_GUN_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
        </select></Field>
        <Field label="銃2丁目"><select style={sel} value={c.gunKey2} onChange={e => up({ gunKey2: e.target.value })}>
          <option value="">なし</option>
          {CATALOG_GUN_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
        </select></Field>
        <Field label="持ち替え"><select style={sel} value={c.gunSwap} onChange={e => up({ gunSwap: e.target.value as DpsSimConfig['gunSwap'] })}>
          <option value="none">本編どおり(自動の持ち替えだけ)</option><option value="onEmpty">弾倉が空で持ち替える</option>
        </select></Field>
        <Field label="近接"><select style={sel} value={c.meleeKey} onChange={e => up({ meleeKey: e.target.value })}>
          <option value="">なし</option>
          {CATALOG_MELEE_KEYS.map(k => <option key={k} value={k}>{k}</option>)}
        </select></Field>
      </div>
      <details open><summary>サブウェポン(刀・格闘・鞭もここ)/Lv</summary>
        <div style={row}>{SUB_KEYS.map(k => {
          const on = subOn(k);
          return (<span key={k} style={{ border: '1px solid #374151', padding: '2px 4px' }}>
            <input type="checkbox" checked={!!on} onChange={e => up({ subs: e.target.checked ? [...c.subs, { key: k, level: 1 }] : c.subs.filter(s => s.key !== k) })} />{k}
            {on && <select style={sel} value={on.level} onChange={e => up({ subs: c.subs.map(s => (s.key === k ? { ...s, level: Number(e.target.value) } : s)) })}>{[1, 2, 3].map(l => <option key={l} value={l}>Lv{l}</option>)}</select>}
          </span>);
        })}</div>
      </details>
      <details open><summary>スキル(枠 {c.skills.length}/{c.skillUncap ? '∞' : skillCap})/Lv</summary>
        <div style={row}><Field label="枠の上限を外す(JSONに残る)"><input type="checkbox" checked={c.skillUncap} onChange={e => up({ skillUncap: e.target.checked })} /></Field></div>
        <div style={row}>{SKILL_KEYS.map(k => {
          const on = skillOn(k);
          return (<span key={k} style={{ border: '1px solid #374151', padding: '2px 4px' }}>
            <input type="checkbox" checked={!!on} disabled={!on && c.skills.length >= skillCap} onChange={e => up({ skills: e.target.checked ? [...c.skills, { key: k, level: 1 }] : c.skills.filter(s => s.key !== k) })} />{SKILLS[k]?.name ?? k}
            {on && <select style={sel} value={on.level} onChange={e => up({ skills: c.skills.map(s => (s.key === k ? { ...s, level: Number(e.target.value) } : s)) })}>{Array.from({ length: skillMaxLevel(k) }, (_, i) => i + 1).map(l => <option key={l} value={l}>Lv{l}</option>)}</select>}
          </span>);
        })}</div>
      </details>
      <div style={row}>
        {(['body', 'arms', 'accessory'] as const).map(slot => (
          <Field key={slot} label={slot}><select style={sel} value={c.equipment[slot]} onChange={e => up({ equipment: { ...c.equipment, [slot]: e.target.value } })}>
            <option value="">なし</option>
            {equipBySlot[slot].map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></Field>
        ))}
      </div>
      <div style={row}>
        <span style={{ color: '#9ca3af' }}>育成</span>
        <button style={btn} onClick={() => setC(applyGrowthPreset(c, 'none'))}>無し</button>
        <button style={btn} onClick={() => setC(applyGrowthPreset(c, 'seventy'))}>7割</button>
        <button style={btn} onClick={() => setC(applyGrowthPreset(c, 'max'))}>最大</button>
        <Field label="熟練度Lv"><Num v={c.masteryLevel} min={1} max={MASTERY_MAX_LEVEL} on={n => up({ masteryLevel: n })} /></Field>
        {PLAYER_UPGRADES.map(u => (
          <Field key={u.id} label={u.label}><Num v={c.upgrades[u.id] ?? 0} min={0} max={PLAYER_UPGRADE_MAX_LEVEL} on={n => up({ upgrades: { ...c.upgrades, [u.id]: n } })} /></Field>
        ))}
      </div>
      <div style={row}>
        <Field label="プレイヤーLv"><Num v={c.playerLevel} min={1} max={99} on={n => up({ playerLevel: n })} /></Field>
        <Field label="攻撃力カード"><Num v={c.attackCards} min={0} max={99} on={n => up({ attackCards: n })} /></Field>
        <Field label="体力の割合"><select style={sel} value={c.hpFrac} onChange={e => up({ hpFrac: Number(e.target.value) })}>
          {[1, 0.5, 0.3].map(f => <option key={f} value={f}>{Math.round(f * 100)}%</option>)}
        </select></Field>
        <Field label="コンボ固定(0=数える)"><Num v={c.comboFixed} min={0} max={99} on={n => up({ comboFixed: n })} /></Field>
        <Field label="対象"><select style={sel} value={c.comboTarget} onChange={e => up({ comboTarget: e.target.value as DpsSimConfig['comboTarget'] })}>
          <option value="both">両方</option><option value="comboMaster">コンボマスター</option><option value="brawler">格闘</option>
        </select></Field>
        <Field label="クリ"><select style={sel} value={c.crit} onChange={e => up({ crit: e.target.value as DpsSimConfig['crit'] })}>
          <option value="roll">実際の抽選</option><option value="always">常に</option><option value="never">無し</option>
        </select></Field>
      </div>
      <div style={row}>
        <Field label="特殊操作を自動で"><input type="checkbox" checked={c.autoSpecials} onChange={e => up({ autoSpecials: e.target.checked })} /></Field>
        <Field label="腕前(頻度とカウンター率)"><Num v={c.skill} min={0} max={1} step={0.1} on={n => up({ skill: n })} /></Field>
        {(Object.entries(DPS_SIM_SKILL_PRESETS) as [string, number][]).map(([k, v]) => (
          <button key={k} style={{ ...btn, background: c.skill === v ? '#1d4ed8' : '#374151' }} onClick={() => up({ skill: v })}>{k === 'novice' ? '初心者' : k === 'mid' ? '中級' : '上級'}{v}</button>
        ))}
      </div>
      <div style={row}>
        <Field label="ボスとの間合い"><select style={sel} value={c.bossEngage} onChange={e => up({ bossEngage: e.target.value as DpsSimConfig['bossEngage'] })}>
          <option value="chase">寄る(主力の射程)</option><option value="fixed">動かない</option>
        </select></Field>
        <Field label="雑魚へ寄る"><select style={sel} value={c.mobEngage} onChange={e => up({ mobEngage: e.target.value as DpsSimConfig['mobEngage'] })}>
          <option value="auto">自動(研究所だけ寄る)</option><option value="fixed">動かない</option><option value="chase">寄る</option>
        </select></Field>
        {DPS_SIM_NO_MOB_STAGES[c.stageId] && <span style={{ color: '#f59e0b' }}>雑魚は測定対象外(本編で通常湧きなし)</span>}
      </div>
      <div style={{ ...row, color: '#9ca3af' }}>
        盤面(ランク{c.rank}): 上限 {(() => { const sp = dpsSimRankSpec(c.rank); return typeof sp.cap === 'number' ? sp.cap : `${sp.cap.min}→${sp.cap.max}`; })()}
        {' '}/ 目標と間隔 {Object.entries(dpsSimRankSpec(c.rank).byKoma).map(([k, v]) => `${k} ${String(v.chaffTarget)}体・${String(v.cdMs)}ms`).join(' / ')}
      </div>
      {c.droppedKeys.length > 0 && <div style={{ ...row, color: '#fca5a5' }}>捨てたキー: {c.droppedKeys.join(' ')}</div>}
      <div style={row}>
        <span style={{ color: '#9ca3af' }}>入れる事件(既定=全部止める)</span>
        {DPS_SIM_EVENT_KINDS.map(k => (
          <label key={k}><input type="checkbox" checked={c.events.includes(k)} onChange={e => up({ events: e.target.checked ? [...c.events, k] : c.events.filter(x => x !== k) })} />{EVENT_LABEL[k]}</label>
        ))}
      </div>
      <div style={row}>
        <Field label="守護霊の固定ビルド"><select style={sel} value="" onChange={e => { const g = FIXED_GUARDIANS.find(x => x.id === e.target.value); if (g) setC(dpsSimConfigFromGuardian(c, g)); }}>
          <option value="">読み込む…</option>
          {FIXED_GUARDIANS.map(g => <option key={g.id} value={g.id}>{g.name}({g.classId}/{g.role})</option>)}
        </select></Field>
        {c.fromGuardian && <span style={{ color: '#a7f3d0' }}>読込: {c.fromGuardian}</span>}
      </div>
      <div style={row}>
        <input style={{ ...sel, width: 120 }} placeholder="プリセット名" value={presetName} onChange={e => setPresetName(e.target.value)} />
        <button style={btn} onClick={() => { if (presetName) { saveDpsSimPreset(presetName, c); setPresets(loadDpsSimPresets()); } }}>保存(タブの間だけ)</button>
        <select style={sel} value="" onChange={e => { const p = presets[e.target.value]; if (p) setC(p); }}>
          <option value="">プリセットを読む…</option>
          {Object.keys(presets).map(k => <option key={k} value={k}>{k}</option>)}
        </select>
      </div>
      <div style={{ ...row, marginTop: 10 }}>
        <button style={{ ...btn, background: '#065f46' }} onClick={() => onStart(c, false)} data-dpssim="start">開始(等速・見る)</button>
        <button style={{ ...btn, background: '#1e3a8a' }} onClick={() => onStart(c, true)} data-dpssim="start-fast">開始(早送り)</button>
        {/* 出口: `?dpssim=1` を外して本編のタイトルへ(Game.tsx のボスメーカー退出と同じ書き方)。 */}
        <button style={btn} onClick={() => { window.location.search = ''; }} data-dpssim="exit">タイトルへ戻る</button>
      </div>
    </div>
  );
};

const fmt = (n: number | null | undefined, d = 1): string => (n === null || n === undefined || !Number.isFinite(n) ? '-' : n.toFixed(d));

const downloadJson = (obj: unknown): void => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dpssim-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

const Hud = ({ onBack }: { onBack: () => void }) => {
  const [res, setRes] = useState<DpsSimResult | null>(null);
  const [open, setOpen] = useState(true);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    const id = window.setInterval(() => setRes(dpsSimResultNow()), 500); // 0.5秒ごと(毎フレーム再描画しない)
    return () => window.clearInterval(id);
  }, []);
  const m = res?.meter;
  const applySpeed = (s: number) => {
    setSpeed(s);
    if (s <= 0) { setDpsSimRunSpeed({ budgetMs: 200 }); setDpsSimRenderSuspended(true); } else { setDpsSimRunSpeed({ stepsPerFrame: s, budgetMs: 0 }); setDpsSimRenderSuspended(false); }
  };
  return (
    <div data-dpssim="hud" style={{ position: 'fixed', left: 4, top: 4, zIndex: 20000, maxWidth: 'min(96vw, 420px)', maxHeight: '70vh', overflow: 'auto', background: 'rgba(0,0,0,0.72)', color: '#e5e7eb', fontSize: 11, padding: 6, fontFamily: 'monospace', pointerEvents: 'auto' }}>
      <div style={row}>
        <button style={btn} onClick={() => setOpen(o => !o)}>{open ? '畳む' : '開く'}</button>
        {[1, 4, 16, 0].map(s => <button key={s} style={{ ...btn, background: speed === s ? '#1d4ed8' : '#374151' }} onClick={() => applySpeed(s)}>{s === 0 ? '最速' : `×${s}`}</button>)}
      </div>
      {open && m && (<>
        <div>時間 {fmt(m.elapsedMs / 1000, 0)}s / 実{fmt((res?.realMs ?? 0) / 1000, 0)}s(×{fmt(res?.speedX, 1)})</div>
        <div>DPS 実減 {fmt(m.damage.dpsReal)} / 数字 {fmt(m.damage.dpsNumbers)} / 直近10s {fmt(m.damage.dpsRecent10s)}</div>
        <div>一撃 最大 {fmt(m.hits.max, 0)} 平均 {fmt(m.hits.mean)} 会心率 {fmt(m.hits.critRate * 100, 0)}%</div>
        <div>撃破 {m.kills.total}({fmt(m.kills.perMin)}/分) 盤面 {m.board.current}/平均{fmt(m.board.mean)}/最大{m.board.max}</div>
        <div>居座り外し {m.squat.removed} ランク {m.rank.last ?? '-'}{res?.mobMeasurable.ok === false && <span style={{ color: '#f59e0b' }}> 雑魚は測定対象外</span>}</div>
        <div style={{ marginTop: 4 }}>手段ごと(実減 / 回数 / 最大 / 会心)</div>
        {Object.entries(m.bySource).slice(0, 12).map(([k, v]) => (
          <div key={k}>{k}: {fmt(v.real, 0)}({fmt(v.share * 100, 0)}%) {v.n}回 最大{fmt(v.max, 0)} 会心{v.crits}</div>
        ))}
        <div style={{ marginTop: 4 }}>型ごとの撃破時間(当たってから / 湧いてから・秒)</div>
        {Object.entries(m.kills.byType).map(([t, v]) => (
          <div key={t}>{t}: {v.n}体 {fmt((v.meanTtkFromHitMs ?? NaN) / 1000, 2)} / {fmt(v.meanTtkFromSpawnMs / 1000, 2)} HP{fmt(v.meanMaxHp, 0)}</div>
        ))}
        <div style={{ marginTop: 4 }}>湧いた型: {Object.entries(m.spawns.byType).map(([t, n]) => `${t}:${n}`).join(' ')}</div>
        <div>区域: {Object.entries(m.spawns.byArea).map(([t, n]) => `${t}:${n}`).join(' ')}</div>
        {m.bossAlive.map(b => <div key={b.type} style={{ color: '#fca5a5' }}>ボス {b.type} {fmt(b.hp, 0)}/{fmt(b.maxHp, 0)} 経過{fmt((b.fightMs ?? 0) / 1000, 0)}s 近接{fmt(b.meleeReachFrac * 100, 0)}%</div>)}
        {res?.posture.bosses.map(b => <div key={b.id} style={{ color: '#d8b4fe' }}>体勢 {b.type} 崩し{b.breaks}回 最初{fmt(b.firstBreakS ?? NaN, 1)}s 紫{fmt(b.purpleS, 1)}s 削り{fmt(b.chipTotal, 0)}/回復{fmt(b.recovered, 0)}(最大{fmt(b.max, 0)})</div>)}
        {res?.bossKills.map((b, i) => <div key={i} style={{ color: '#fde68a' }}>撃破 {b.type} {fmt((b.fightMs ?? 0) / 1000, 1)}s(帯{b.band[0]}-{b.band[1]} 差{fmt(b.diffFromBandS, 1)})</div>)}
      </>)}
      {open && (
        <details><summary>ボスを出す</summary>
          <div style={row}>{DPS_SIM_BOSSES.map(b => <button key={b.label} style={btn} onClick={() => spawnDpsSimBoss(b.type, b.glenForm2 === true)}>{b.label}</button>)}</div>
        </details>
      )}
      <div style={row}>
        <button style={btn} onClick={() => { void resolveDpsSimSites(dpsSimResultNow()).then(r => { if (r) downloadJson(r); }); }}>JSON保存</button>
        <button style={btn} onClick={() => { void resolveDpsSimSites(dpsSimResultNow()).then(r => { if (r) void navigator.clipboard?.writeText(JSON.stringify(r)); }); }}>コピー</button>
        <button style={{ ...btn, background: '#7f1d1d' }} onClick={() => { stopDpsSim(); onBack(); }}>止めて設定へ</button>
      </div>
    </div>
  );
};

const Root = () => {
  const [mode, setMode] = useState<'setup' | 'running'>('setup');
  const [initial] = useState(() => loadDpsSimLast());
  const start = async (c: DpsSimConfig, fast: boolean) => {
    setMode('running');
    await startDpsSim(c, fast ? { budgetMs: 200, suspendRender: true } : { stepsPerFrame: 1 });
  };
  return (
    <>
      <App bare onExternalStart={(s) => registerDpsSimApp({ start: s })} />
      {mode === 'setup' && <Setup initial={initial} onStart={(c, f) => { void start(c, f); }} />}
      {mode === 'running' && <Hud onBack={() => setMode('setup')} />}
    </>
  );
};

/** ヘッドレス用の窓口(`window.__dpsSim`)。run(config, durationSec) で結果の JSON を返す。 */
const installWindowApi = (): void => {
  (window as unknown as Record<string, unknown>).__dpsSim = {
    run: (config: unknown, durationSec: number, opts?: Parameters<typeof runDpsSim>[2]) => runDpsSim(config, durationSec, opts),
    start: (config: unknown, opts?: Parameters<typeof startDpsSim>[1]) => startDpsSim(config, opts),
    stop: () => stopDpsSim(),
    result: () => dpsSimResultNow(),
    resolve: (r?: DpsSimResult | null) => resolveDpsSimSites(r ?? dpsSimResultNow()),
    running: () => dpsSimRunning(),
    boss: (type: string, glenForm2 = false) => spawnDpsSimBoss(type, glenForm2),
    bosses: () => DPS_SIM_BOSSES.map(b => b.label),
    speed: (o: { stepsPerFrame?: number; budgetMs?: number }) => setDpsSimRunSpeed(o),
    render: (on: boolean) => setDpsSimRenderSuspended(!on),
    probe: () => dpsSimProbe(),
    multCheck: () => dpsSimMultCheck(),
    normalize: (c: unknown) => normalizeDpsSimConfig(c),
  };
};

export const mountDpsSim = (el: HTMLElement): void => {
  installWindowApi();
  createRoot(el).render(<StrictMode><Root /></StrictMode>);
};
