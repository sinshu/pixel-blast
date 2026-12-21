/**
 * 数値補間・カーブ評価・2Dフィールド補間などの共通数学ユーティリティ。
 * すべての爆発ジェネレーターから共有して利用できます。
 */
((root, factory) => {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.math = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  /** 値を [min, max] の範囲に収めます。 */
  function clamp(value, min = 0, max = 1) {
    return Math.min(max, Math.max(min, value));
  }

  /** a と b の間を t (0..1) で線形補間します。 */
  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * エルミート補間による滑らかなステップ関数 (GLSL の smoothstep 相当)。
   * edge0 以下で 0、edge1 以上で 1 になり、両端で傾きが 0 になります。
   */
  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }

  /**
   * 区分線形キーフレーム曲線 [t0, v0, t1, v1, ...] を時刻 t で評価します。
   * 範囲外は最初または最後のキーフレーム値を返します。
   */
  function sampleCurve(t, keyframes) {
    for (let i = 2; i < keyframes.length; i += 2) {
      if (t < keyframes[i]) {
        const t0 = keyframes[i - 2];
        const v0 = keyframes[i - 1];
        const t1 = keyframes[i];
        const v1 = keyframes[i + 1];
        return mix(v0, v1, clamp((t - t0) / (t1 - t0)));
      }
    }
    return keyframes[keyframes.length - 1];
  }

  /**
   * Catmull-Rom スプラインによる 1 次元の 3 次補間。
   * 移流ステップを繰り返しても細かい皺（しわ）がぼやけにくくなります。
   */
  function cubicInterpolate(a, b, c, d, f) {
    return b + 0.5 * f * (
      c - a + f * (
        2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)
      )
    );
  }

  /** 2D 配列の 1 行（水平方向 4 点）を 3 次補間します。 */
  function sampleRowCubic(field, index, fx) {
    return cubicInterpolate(
      field[index - 1],
      field[index],
      field[index + 1],
      field[index + 2],
      fx
    );
  }

  /**
   * 2D スカラー場を双 3 次 (bicubic) 補間でサンプリングします。
   * index は基準セル (floor(x), floor(y)) の配列オフセット、
   * fx / fy はセル内の小数部 [0, 1) です。
   */
  function sampleField2D(field, width, index, fx, fy) {
    return cubicInterpolate(
      sampleRowCubic(field, index - width, fx),
      sampleRowCubic(field, index, fx),
      sampleRowCubic(field, index + width, fx),
      sampleRowCubic(field, index + 2 * width, fx),
      fy
    );
  }

  return {
    clamp,
    mix,
    smoothstep,
    sampleCurve,
    cubicInterpolate,
    sampleField2D,
  };
});
