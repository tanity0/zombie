// DPSシミュレーション(開発用・research/DPS_SIM_PLAN.md)の「1発の呼び出し元」を、変換後の行からソースの行へ戻す。
//
// 計測はスタックの位置(Vite が変換した後の 行:列)で呼び出し元を覚える。変換で行がずれる(型の行が消える)ので、
// 開発サーバが変換後のコードの末尾に付けているインラインのソースマップ(base64 の JSON)で元の行へ戻す。
// ゲームの式には一切触れない(計測の表示だけ)。ソースマップが無い(本番の束ね・テスト)時は戻さずにそのまま。

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX: Record<string, number> = Object.fromEntries([...B64].map((c, i) => [c, i]));

/** 1つの区切り(セグメント)の VLQ を数の並びへ。 */
const decodeVlqSegment = (seg: string): number[] => {
  const out: number[] = [];
  let value = 0, shift = 0;
  for (const ch of seg) {
    const d = B64_INDEX[ch];
    if (d === undefined) return out;
    value += (d & 31) << shift;
    if (d & 32) { shift += 5; continue; }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0; shift = 0;
  }
  return out;
};

/** mappings を「変換後の行ごとの [列, ソース行(0始まり)] の並び」へ(列の昇順)。純関数。 */
export const decodeSourceMapLines = (mappings: string): [number, number][][] => {
  const lines: [number, number][][] = [];
  let srcLine = 0, srcIdx = 0, srcCol = 0;
  for (const lineStr of mappings.split(';')) {
    let genCol = 0;
    const row: [number, number][] = [];
    if (lineStr) for (const seg of lineStr.split(',')) {
      const v = decodeVlqSegment(seg);
      if (v.length === 0) continue;
      genCol += v[0];
      if (v.length >= 4) {
        srcIdx += v[1]; srcLine += v[2]; srcCol += v[3];
        row.push([genCol, srcLine]);
      }
    }
    lines.push(row);
  }
  void srcIdx; void srcCol;
  return lines;
};

/** 変換後の 行・列(どちらも1始まり=スタックの表記)→ ソースの行(1始まり)。見つからなければ null。純関数。 */
export const lookupSourceLine = (lines: readonly (readonly [number, number])[][], genLine1: number, genCol1: number): number | null => {
  const row = lines[genLine1 - 1];
  if (!row || row.length === 0) return null;
  const col0 = genCol1 - 1;
  let best: readonly [number, number] | null = null;
  for (const seg of row) { if (seg[0] <= col0) best = seg; else break; }
  return (best ?? row[0])[1] + 1;
};

const cache = new Map<string, Promise<[number, number][][] | null>>();
const loadMap = (url: string): Promise<[number, number][][] | null> => {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      try {
        const txt = await (await fetch(url)).text();
        // (印の文字列をそのまま書くと、Vite がこのファイル自身のソースマップの印と取り違える=分けて組む)
        const m = new RegExp('//# source' + 'MappingURL=data:application/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\\s*$').exec(txt);
        if (!m) return null;
        const json = JSON.parse(atob(m[1])) as { mappings?: string };
        return json.mappings ? decodeSourceMapLines(json.mappings) : null;
      } catch { return null; }
    })();
    cache.set(url, p);
  }
  return p;
};

/** 位置(url・変換後の行:列)の並び → ソースの「ファイル:行」。戻せなかった物は入れない。 */
export const resolveDpsSimPositions = async (
  pos: readonly { key: string; url: string; short: string; line: number; col: number }[],
): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  if (typeof fetch === 'undefined') return out;
  for (const p of pos) {
    const lines = await loadMap(p.url);
    const src = lines ? lookupSourceLine(lines, p.line, p.col) : null;
    if (src !== null) out[p.key] = `${p.short}:${src}`;
  }
  return out;
};
