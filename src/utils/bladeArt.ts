// 刃系テクスチャの「絵の中の刃先の向き」(v0.25.3081)。
//
// 社長報告「スカジ達の刃予兆、ちゃんと針っぽく飛んで行ってないかも。横向きで飛んだりしてる」の真因:
// 刃の絵は素材ごとに**刃先が向いている角度**が違う(スカジの氷刃≈-62.8°/ラフィの骨刃=下の尾の先≈+82°)。
// 本物の刃は `rotation = 進行方向 - この値` で刃先を進行方向へ向けているが、**予兆(扇状バースト)側で
// この補正を掛け忘れていた**ため、進行方向と絵の向きがズレて「横向きに飛ぶ」ように見えていた。
//
// ★ここに置く理由: 値の出どころを1つにするため(同じ値を2箇所で管理しない=CLAUDE.md)。
// 描画(pixiScene)と、予兆を撒く側(store)の**両方**から読む。ただの数値なので renderer-agnostic
// (PixiJSに一切依存しない)=store から読んでも層の掟に反しない。
export const SKADI_BLADE_NATIVE_ANGLE = -62.8 * Math.PI / 180;
// ラフィの骨刃(sprites/rafi-blade.png・43×128): 尖っているのは**下の細い尾**(1本の針のように細る)。上は棘が扇状に並ぶ房。
// 社長指示2026-12-01「投げる時、骨の尖ってる方を前にして」: 飛ぶ骨は尾の先を前へ向ける=絵の中心(21.5,64)から
// 尾の先(29.5,127.5)への向き(≈+82°)。旧値 -90°(房を前)は尖った尾が後ろになっていた。
// ※叩きつけ・薙ぎで手に持つ刃は pixiScene の RAFI_BLADE_GRIP/TIP_FRAC(尾を握り房を振る)で別に持つ=この値は飛ぶ骨だけ。
export const RAFI_BLADE_NATIVE_ANGLE = Math.atan2(127.5 - 64, 29.5 - 21.5);
// PACING_PUZZLE.md §10-13/§10-14#11(フィルの羽根散弾=fx/phill-feather.png)。素材の先端(尖った側)は
// 目視で左上(≈-135°)を向いている(実測未受領=目視の叩き台)。
export const PHILL_FEATHER_NATIVE_ANGLE = -135 * Math.PI / 180;

/** テクスチャ名から刃先の向きの補正を引く。未知の絵は0(補正なし)。 */
export const bladeNativeAngle = (texture: string): number =>
  texture === 'rafi-blade' ? RAFI_BLADE_NATIVE_ANGLE
    : texture === 'skadi-ice-blade' ? SKADI_BLADE_NATIVE_ANGLE
      : texture === 'fx/phill-feather' ? PHILL_FEATHER_NATIVE_ANGLE
        : 0;
