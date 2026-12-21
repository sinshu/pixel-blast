/**
 * グレネード系爆発ジェネレーターの定数・タイムライン・配置・パラメータ・プリセット定義。
 *
 * 白い閃光から地面の火柱が立ち上がり、奥の冠火球 (crown) と手前の突き上げ火球 (surge) が
 * 二段に膨らんで巻き上がり、赤い芯を煙が包んで霧散する爆発を表現します。
 */
((root, factory) => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const math = isNode ? require('../../core/math.js') : root.PixelBlast.math;
  const color = isNode ? require('../../core/color.js') : root.PixelBlast.color;
  const api = factory(math, color);
  if (isNode) {
    module.exports = api;
  } else {
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.grenadeConfig = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math, color) => {
  'use strict';
  const { sampleCurve } = math;
  const { shiftHexColor } = color;

  /** スプライト寸法と再生仕様（1px = ドット絵の1ドット） */
  const WIDTH = 128;
  const HEIGHT = 176;
  const DISPLAY_WIDTH = 101;
  const FLOOR_Y = 162;
  const FPS = 30;
  const PREVIEW_FRAME = 14;
  const DEFAULT_SEED = 43456;

  /** 流体移流シミュレーションを開始するフレーム番号 (TIMELINE_POSES[4] === 5.25) */
  const FLOW_START_FRAME = 4;

  /**
   * クラシック（標準）の 16 色パレット。
   * - 0     : 透明 (null)
   * - 1..6  : 煙・煤の 6 階調（暗い焦げ茶 → 明るい灰茶）
   * - 7..15 : 炎の 9 階調（深紅 → 橙 → 黄 → 白熱ハイライト）
   */
  const BASE_PALETTE = [
    null,
    '#281808', '#382810', '#483820', '#685840', '#807058', '#a09078',
    '#600000', '#902800', '#b84808', '#d06020', '#e88830',
    '#f8b040', '#f8d828', '#f8f880', '#f8f8f8',
  ];

  const SMOKE_COLOR_START = 1;
  const SMOKE_COLOR_COUNT = 6;
  const FIRE_COLOR_START = 7;
  const FIRE_COLOR_COUNT = 9;

  /**
   * 52 コマ分のシミュレーション時刻 t (0 .. 31)。
   * 着火〜立ち上がりは大きく進めてキレを出し、火球が頂点で巻き上がる中盤は
   * 細かく刻んでボリューム感を見せます。最終コマ (t = 31) は完全に消えた余白です。
   */
  const TIMELINE_POSES = [
    0, 2, 3.5, 4.4, 5.25, 6, 6.6, 7.2, 7.75, 8.25, 8.7, 9.15,
    9.6, 10, 10.4, 10.8, 11.2, 11.6, 12, 12.4, 12.8, 13.2, 13.65, 14.1,
    14.55, 15, 15.5, 16, 16.5, 17, 17.5, 18, 18.6, 19.2, 19.8, 20.4,
    21, 21.6, 22.2, 22.8, 23.4, 24, 24.6, 25.2, 25.8, 26.4, 27, 27.8,
    28.6, 29.5, 30.5, 31,
  ];

  /** 奥・上段の火球（crown）の中心 Y 座標キーフレーム */
  const HEAD_Y_CURVE = [
    5.25, 119, 6, 94, 6.6, 78, 7.2, 70, 8, 64, 9, 58, 11, 51,
    13, 47, 16, 42, 20, 35, 23, 30, 26, 26, 30, 21,
  ];

  /** 手前・下から突き上げる第二火球（surge）の中心 Y 座標キーフレーム */
  const FRONT_Y_CURVE = [
    5, 137, 6, 119, 7, 104, 7.7, 105, 9, 102, 11, 93, 14, 77,
    16, 67, 18, 60, 20, 54, 23, 43, 26, 32, 30, 22,
  ];

  /**
   * 巻き上がる雲のローカル空間における親ローブ（楕円体の塊）の配置。
   * 各要素は [中心X, 中心Y, 半径X, 半径Y, 初期奥行きZ, 残留熱量] を表します。
   * 先頭要素 (index 0) は背面を支える大きな核、以降は表面の凹凸を作るローブです。
   */
  const CROWN_LOBES = [
    [0, 1, 29, 26, -16, 0],
    [-18, -6, 13, 14, -5, 0], [17, -5, 14, 15, -5, 0],
    [-5, -14, 15, 14, -3, 0], [10, -13, 13, 12, -6, 0],
    [-18, 10, 12, 12, -3, 0], [17, 10, 13, 12, -3, 0],
    [0, 17, 16, 14, -3, 0],
    [-9, -4, 13, 13, 2, 0.4], [11, -6, 13, 11, 2, 0.6],
    [-12, 9, 12, 11, 4, 0], [10, 9, 13, 12, 5, 0.6],
    [0, 1, 11, 10, 8, 0.6],
  ];

  /** 手前から突き上げて crown を追い抜く第二火球のローブ配置 */
  const SURGE_LOBES = [
    [0, 1, 26, 26, -15, 0],
    [-16, 2, 12, 15, -2, 0], [16, 2, 12, 16, -2, 0],
    [3, 15, 15, 14, -2, 0],
    [-12, -10, 11, 14, 0, 0.5], [12, -10, 12, 13, 0, 0.8],
    [-1, -13, 15, 15, 3, 1],
    [-12, 8, 10, 13, 5, 0], [12, 7, 11, 14, 5, 0.4],
    [-3, -4, 14, 14, 6, 0.6],
    [-3, 14, 11, 12, 6, 0.4], [12, 12, 10, 10, 3, -0.2],
  ];

  /**
   * UI 生成およびパラメータ正規化に使うスキーマ定義。
   * affects: 'palette' の項目は再シミュレーションなしで即座に色だけ反映できます。
   */
  const PARAMETERS = [
    {
      key: 'fireHue',
      label: '炎の色相',
      group: 'color',
      type: 'range',
      min: -180,
      max: 180,
      step: 5,
      default: 0,
      unit: '°',
      affects: 'palette',
    },
    {
      key: 'fireSaturation',
      label: '炎の彩度',
      group: 'color',
      type: 'range',
      min: 0.3,
      max: 1.5,
      step: 0.05,
      default: 1.0,
      unit: '×',
      affects: 'palette',
    },
    {
      key: 'smokeHue',
      label: '煙の色相',
      group: 'color',
      type: 'range',
      min: -180,
      max: 180,
      step: 5,
      default: 0,
      unit: '°',
      affects: 'palette',
    },
    {
      key: 'smokeLightness',
      label: '煙の明るさ',
      group: 'color',
      type: 'range',
      min: -0.3,
      max: 0.3,
      step: 0.02,
      default: 0,
      unit: '',
      affects: 'palette',
    },
    {
      key: 'scale',
      label: 'サイズ',
      group: 'shape',
      type: 'range',
      min: 0.65,
      max: 1.15,
      step: 0.05,
      default: 1.0,
      unit: '×',
      affects: 'simulation',
    },
    {
      key: 'intensity',
      label: '火力・熱量',
      group: 'shape',
      type: 'range',
      min: -2.0,
      max: 2.0,
      step: 0.1,
      default: 0.0,
      unit: '',
      affects: 'simulation',
    },
    {
      key: 'turbulence',
      label: '乱流・うねり',
      group: 'shape',
      type: 'range',
      min: 0.5,
      max: 1.6,
      step: 0.05,
      default: 1.0,
      unit: '×',
      affects: 'simulation',
    },
    {
      key: 'sparks',
      label: '火の粉・飛沫',
      group: 'shape',
      type: 'range',
      min: 0.0,
      max: 2.0,
      step: 0.1,
      default: 1.0,
      unit: '×',
      affects: 'simulation',
    },
    {
      key: 'wind',
      label: '風向き',
      group: 'shape',
      type: 'range',
      min: -1.5,
      max: 1.5,
      step: 0.1,
      default: 0.0,
      unit: '',
      affects: 'simulation',
    },
  ];

  /**
   * 事前用意されたプリセット一覧。
   * 先頭の `classic` はリファクタリング前と完全に同じ爆発を再現します。
   */
  const PRESETS = [
    {
      id: 'classic',
      name: 'クラシック',
      description: '標準のアーケード風グレネード爆発',
      params: {
        fireHue: 0,
        fireSaturation: 1.0,
        smokeHue: 0,
        smokeLightness: 0,
        scale: 1.0,
        intensity: 0.0,
        turbulence: 1.0,
        sparks: 1.0,
        wind: 0.0,
      },
    },
    {
      id: 'napalm',
      name: 'ナパーム',
      description: '高火力と濃い黒煙が激しく渦巻く焼夷爆発',
      params: {
        fireHue: -10,
        fireSaturation: 1.25,
        smokeHue: -10,
        smokeLightness: -0.16,
        scale: 1.05,
        intensity: 1.1,
        turbulence: 1.25,
        sparks: 1.4,
        wind: 0.0,
      },
    },
    {
      id: 'plasma',
      name: 'プラズマ',
      description: '青白く弾けるエネルギー爆発と冷たい煙',
      params: {
        fireHue: 180,
        fireSaturation: 1.15,
        smokeHue: 175,
        smokeLightness: 0.04,
        scale: 1.0,
        intensity: 0.9,
        turbulence: 1.1,
        sparks: 1.7,
        wind: 0.0,
      },
    },
    {
      id: 'acid',
      name: 'アシッド',
      description: '蛍光グリーンの閃光と深緑の毒煙',
      params: {
        fireHue: 80,
        fireSaturation: 1.1,
        smokeHue: 75,
        smokeLightness: -0.06,
        scale: 1.0,
        intensity: 0.3,
        turbulence: 1.3,
        sparks: 1.1,
        wind: 0.0,
      },
    },
    {
      id: 'arcane',
      name: 'アルカナ',
      description: '紫とマゼンタに燃え上がる魔力爆発',
      params: {
        fireHue: -75,
        fireSaturation: 1.15,
        smokeHue: -80,
        smokeLightness: -0.08,
        scale: 1.0,
        intensity: 0.6,
        turbulence: 1.15,
        sparks: 1.5,
        wind: 0.0,
      },
    },
    {
      id: 'smoke',
      name: 'スモークボム',
      description: '炎を抑えて白灰色の煙幕が大きく広がる',
      params: {
        fireHue: 5,
        fireSaturation: 0.75,
        smokeHue: 180,
        smokeLightness: 0.22,
        scale: 1.05,
        intensity: -1.6,
        turbulence: 0.85,
        sparks: 0.3,
        wind: 0.0,
      },
    },
    {
      id: 'compact',
      name: 'ミニボム',
      description: 'コンパクトでキレのある小型爆発',
      params: {
        fireHue: 5,
        fireSaturation: 1.05,
        smokeHue: 0,
        smokeLightness: 0.04,
        scale: 0.75,
        intensity: 0.2,
        turbulence: 0.9,
        sparks: 0.8,
        wind: 0.0,
      },
    },
  ];

  function getHeadY(t) {
    return sampleCurve(t, HEAD_Y_CURVE);
  }

  function getFrontY(t) {
    return sampleCurve(t, FRONT_Y_CURVE);
  }

  /**
   * 現在のカラーパラメータから 16 色パレットを生成します。
   * すべての色パラメータが初期値の場合は、基準パレットをそのまま複製して返します。
   */
  function resolveGrenadePalette(params = {}) {
    if (Array.isArray(params.paletteOverride) && params.paletteOverride.length === BASE_PALETTE.length) {
      return params.paletteOverride.slice();
    }

    const fireHue = params.fireHue || 0;
    const fireSaturation = params.fireSaturation !== undefined ? params.fireSaturation : 1;
    const smokeHue = params.smokeHue || 0;
    const smokeLightness = params.smokeLightness || 0;

    if (fireHue === 0 && fireSaturation === 1 && smokeHue === 0 && smokeLightness === 0) {
      return BASE_PALETTE.slice();
    }

    return BASE_PALETTE.map((hex, index) => {
      if (index === 0 || !hex) return null;
      if (index >= SMOKE_COLOR_START && index < SMOKE_COLOR_START + SMOKE_COLOR_COUNT) {
        return shiftHexColor(hex, {
          hueShift: smokeHue,
          saturationScale: smokeLightness > 0.12 ? Math.max(0.25, 1 - smokeLightness * 2.2) : 1,
          lightnessShift: smokeLightness,
        });
      }
      return shiftHexColor(hex, {
        hueShift: fireHue,
        saturationScale: fireSaturation,
        lightnessShift: 0,
        preserveWhite: true,
      });
    });
  }

  return {
    WIDTH,
    HEIGHT,
    DISPLAY_WIDTH,
    FLOOR_Y,
    FPS,
    PREVIEW_FRAME,
    DEFAULT_SEED,
    FLOW_START_FRAME,
    BASE_PALETTE,
    SMOKE_COLOR_START,
    SMOKE_COLOR_COUNT,
    FIRE_COLOR_START,
    FIRE_COLOR_COUNT,
    TIMELINE_POSES,
    CROWN_LOBES,
    SURGE_LOBES,
    PARAMETERS,
    PRESETS,
    getHeadY,
    getFrontY,
    resolveGrenadePalette,
  };
});
