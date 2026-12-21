/**
 * パレットの色空間変換（Hex / RGB / HSL）およびカラーランプ調整ユーティリティ。
 * パレットベースで色を変えることで、シミュレーションを再実行せずに
 * リアルタイムに炎や煙の色テーマを切り替えられます。
 */
((root, factory) => {
  const math = typeof module !== 'undefined' && module.exports
    ? require('./math.js')
    : root.PixelBlast.math;
  const api = factory(math);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.color = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math) => {
  'use strict';
  const { clamp } = math;

  /** "#rrggbb" を { r, g, b } (各 0..255) に変換します。 */
  function hexToRgb(hex) {
    const value = Number.parseInt(hex.slice(1), 16);
    return {
      r: (value >> 16) & 255,
      g: (value >> 8) & 255,
      b: value & 255,
    };
  }

  /** RGB (0..255) を "#rrggbb" 文字列に変換します。 */
  function rgbToHex(r, g, b) {
    const toByte = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
    return '#' + toByte(r) + toByte(g) + toByte(b);
  }

  /** RGB (0..255) を HSL (h: 0..360, s: 0..1, l: 0..1) に変換します。 */
  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const delta = max - min;
    const l = (max + min) / 2;

    if (delta === 0) return { h: 0, s: 0, l };

    const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let h;
    if (max === rn) {
      h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / delta + 2) * 60;
    } else {
      h = ((rn - gn) / delta + 4) * 60;
    }
    return { h, s, l };
  }

  /** HSL (h: 0..360, s: 0..1, l: 0..1) を RGB (0..255) に変換します。 */
  function hslToRgb(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    if (s <= 0) {
      const v = l * 255;
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hueToChannel = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    const hk = hue / 360;
    return {
      r: hueToChannel(hk + 1 / 3) * 255,
      g: hueToChannel(hk) * 255,
      b: hueToChannel(hk - 1 / 3) * 255,
    };
  }

  /**
   * 16進カラー文字列の色相・彩度・明度を調整します。
   * 無変更（hueShift=0, saturationScale=1, lightnessShift=0）の場合は
   * 丸め誤差を避けるため元の文字列をそのまま返します。
   */
  function shiftHexColor(hex, {
    hueShift = 0,
    saturationScale = 1,
    lightnessShift = 0,
    preserveWhite = false,
  } = {}) {
    if (!hex) return hex;
    if (hueShift === 0 && saturationScale === 1 && lightnessShift === 0) {
      return hex;
    }

    const { r, g, b } = hexToRgb(hex);
    const hsl = rgbToHsl(r, g, b);

    // 白熱ハイライト（非常に高明度かつ無彩色に近い色）は白さを保つ
    if (preserveWhite && hsl.l >= 0.94 && hsl.s <= 0.12) {
      return hex;
    }

    const nextH = (hsl.h + hueShift + 360) % 360;
    const nextS = clamp(hsl.s * saturationScale, 0, 1);
    const nextL = clamp(hsl.l + lightnessShift, 0.04, 0.98);
    const rgb = hslToRgb(nextH, nextS, nextL);
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  }

  /**
   * パレット配列 [null, '#rrggbb', ...] を Canvas 書き込み用の
   * 24bit RGB 整数配列へ変換します。透明 (null) は 0 になります。
   */
  function paletteToRgbInts(palette) {
    return palette.map((hex) => (hex ? Number.parseInt(hex.slice(1), 16) : 0));
  }

  return {
    hexToRgb,
    rgbToHex,
    rgbToHsl,
    hslToRgb,
    shiftHexColor,
    paletteToRgbInts,
  };
});
