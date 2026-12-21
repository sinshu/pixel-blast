/**
 * 決定的な擬似乱数 (PRNG) と 2D バリューノイズの生成器。
 * 同じシードを与えれば、フレーム順に関わらず常に同じ乱数列・ノイズ場が得られます。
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
    root.PixelBlast.random = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math) => {
  'use strict';
  const { mix } = math;

  /**
   * 32bit 線形合同法 (LCG: Numerical Recipes 定数) による乱数生成器。
   * [0, 1) の一様乱数を返します。
   */
  function createRng(seed) {
    let state = seed | 0;
    return function nextRandom() {
      state = (Math.imul(1664525, state) + 1013904223) | 0;
      return (state >>> 0) / 4294967296;
    };
  }

  /**
   * 256×256 周期の 2D バリューノイズを生成します。
   * 戻り値の関数 noise(x, y) は概ね [-1, 1] の滑らかな値を返します。
   */
  function createValueNoise2D(random) {
    const grid = Float32Array.from({ length: 65536 }, () => 2 * random() - 1);
    return function noise(x, y) {
      const i = Math.floor(x);
      const j = Math.floor(y);
      const u = x - i;
      const v = y - j;

      const row0 = (j & 255) << 8;
      const a = (i & 255) + row0;
      const b = ((i + 1) & 255) + row0;

      // エルミート曲線で格子点間を滑らかに補間
      const su = u * u * (3 - 2 * u);
      const sv = v * v * (3 - 2 * v);
      return mix(
        mix(grid[a], grid[b], su),
        mix(grid[(a + 256) & 65535], grid[(b + 256) & 65535], su),
        sv
      );
    };
  }

  return {
    createRng,
    createValueNoise2D,
  };
});
