// OKLCH → sRGB 変換と WCAG 2.x のコントラスト比。app/tokens.css の色トークン検査用。
// 変換式は CSS Color 4 の OKLab 定義（Björn Ottosson）に従う。sRGB 範囲外は各成分を [0,1] にクリップする。
// 戻り値は線形sRGB（ガンマ補正前）。WCAG の相対輝度はこの線形値から直接求められる。

export function oklchToLinearSrgb(l, c, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return lin.map((x) => Math.min(1, Math.max(0, x)));
}

/** 線形sRGB → 相対輝度（WCAG）。入力は線形値（oklchToLinearSrgb の出力） */
export function relativeLuminance([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(c1, c2) {
  const [hi, lo] = [relativeLuminance(c1), relativeLuminance(c2)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** "oklch(46% 0.13 152)" → [l, c, h]。トークン定義の書式だけを扱う */
export function parseOklch(text) {
  const m = String(text).match(/oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)/);
  if (!m) return null;
  return [Number(m[1]) / 100, Number(m[2]), Number(m[3])];
}
