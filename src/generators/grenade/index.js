/**
 * グレネード系爆発ジェネレーターの定義とレジストリ登録。
 *
 * `config.js`（パラメータ・プリセット・曲線）、`flow.js`（渦輪流体移流）、
 * `layers.js`（各描画レイヤー・ソフトZバッファ・減色）を統合して、
 * 共通インターフェースに沿ったジェネレーターインスタンスを生成します。
 */
((root, factory) => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const math = isNode ? require('../../core/math.js') : root.PixelBlast.math;
  const random = isNode ? require('../../core/random.js') : root.PixelBlast.random;
  const registry = isNode ? require('../../core/registry.js') : root.PixelBlast.registry;
  const config = isNode ? require('./config.js') : root.PixelBlast.grenadeConfig;
  const flow = isNode ? require('./flow.js') : root.PixelBlast.grenadeFlow;
  const layers = isNode ? require('./layers.js') : root.PixelBlast.grenadeLayers;

  const definition = factory(math, random, config, flow, layers);
  registry.register(definition);

  if (isNode) {
    module.exports = definition;
  } else {
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.generators = root.PixelBlast.generators || {};
    root.PixelBlast.generators.grenade = definition;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math, randomModule, config, flowModule, layers) => {
  'use strict';

  const { smoothstep, sampleCurve } = math;
  const { createRng, createValueNoise2D } = randomModule;
  const { advectFlow } = flowModule;
  const {
    WIDTH,
    HEIGHT,
    DISPLAY_WIDTH,
    FPS,
    PREVIEW_FRAME,
    DEFAULT_SEED,
    FLOW_START_FRAME,
    TIMELINE_POSES,
    CROWN_LOBES,
    SURGE_LOBES,
    PARAMETERS,
    PRESETS,
    getHeadY,
    getFrontY,
    resolveGrenadePalette,
  } = config;

  /**
   * 指定シードと正規化済みパラメータから、フレーム生成インスタンスを作ります。
   * 流体場 (flowCache) のみをステップ順にキャッシュすることで、
   * どのフレーム番号へ直接シークしても順次再生と完全に同じピクセルが得られます。
   */
  function createGrenadeInstance(seed, params) {
    const rng = createRng(seed);
    const noise = createValueNoise2D(rng);
    const signed = () => 2 * rng() - 1;

    // シード由来の個体差（傾き・左右反転・渦の非対称性）
    const baseLean = signed() * 4;
    const mirror = signed() < 0 ? 1 : -1;
    const roll = signed() * 0.45;
    const lean = baseLean + (params.wind || 0) * 6;

    // 奥の冠火球 (crown) と手前の突き上げ火球 (surge)、および飛沫粒子を初期化
    const crownBank = layers.buildCloudBank(rng, CROWN_LOBES);
    const surgeBank = layers.buildCloudBank(rng, SURGE_LOBES);
    const particles = layers.buildParticles(rng, params.sparks);

    const buffers = layers.createLayerBuffers();
    const flowCache = [];
    const palette = resolveGrenadePalette(params);
    const pixelCount = WIDTH * HEIGHT;

    /** 指定フレーム番号までの流体移流を遅延計算してキャッシュします。 */
    function prepareFlow(frameIndex) {
      for (let n = Math.max(FLOW_START_FRAME, flowCache.length); n <= frameIndex; n++) {
        const t = TIMELINE_POSES[n];
        const dt = t - TIMELINE_POSES[n - 1];
        flowCache[n] = advectFlow(flowCache[n - 1], t, dt, noise, {
          lean,
          roll,
          turbulence: params.turbulence,
        });
      }
      return flowCache[frameIndex];
    }

    /**
     * 0 始まりのフレーム番号を受け取り、WIDTH × HEIGHT のパレット番号配列を返します。
     */
    function frame(frameIndex) {
      const t = TIMELINE_POSES[frameIndex];
      const out = new Uint8Array(pixelCount);
      const scale = params.scale;

      buffers.clear();

      // 1. 着火直後の鋭い閃光と地面の衝撃ボウル
      if (t < 6.6) {
        layers.renderIgnition(out, t, noise, params);
      }

      // 2. 火柱・2 段火球の深度合成と減色シェーディング
      if (t >= 5.25 && t < 30) {
        const currentFlow = prepareFlow(frameIndex);
        const wind = lean * smoothstep(6, 24, t);
        const cy = getHeadY(t);
        const fy = getFrontY(t);

        const rx = sampleCurve(t, [5, 6, 6, 14, 7, 20, 8, 25, 9, 30, 12, 31, 22, 32, 29, 30]) * scale;
        const ry = sampleCurve(t, [5, 9, 6, 19, 7, 28, 10, 31, 13, 27, 20, 25, 25, 19, 29, 13]) * scale;
        const crownHeat = sampleCurve(t, [
          5, 1, 6.5, 3.6, 8.2, 4, 9.6, 2.1, 11.4, 0.9,
          13, -0.35, 14.5, -1.95, 16.5, -3.9, 19, -6,
        ]);

        const frontW = sampleCurve(t, [5, 12, 6, 19, 7, 23, 9, 26, 12, 29, 16, 30, 21, 29, 26, 25]) * scale;
        const frontH = sampleCurve(t, [
          5, 9, 6, 16, 7, 19, 8, 25, 10, 29, 12, 33, 15, 31,
          18, 27, 20, 25, 23, 18, 26, 9, 29, 6,
        ]) * scale;
        const frontHeat = sampleCurve(t, [
          5, 3, 7, 3.35, 8, 3, 9.4, 2.15, 11.7, 0.84,
          13.4, -0.5, 15, -1.95, 16.75, -3.8, 19.5, -6,
        ]);

        if (t < 28) {
          layers.renderPlume(buffers, currentFlow, t, { wind, cy, rx, ry, fy, frontW }, noise, params);
        }
        if (t >= 6) {
          const state = { mirror, roll };
          layers.renderCloudBank(
            buffers, currentFlow, crownBank, false,
            { t, cx: wind, cy, rx, ry, depthOffset: 0, baseHeat: crownHeat },
            state, noise, params
          );
          layers.renderCloudBank(
            buffers, currentFlow, surgeBank, true,
            { t, cx: wind * 0.65, cy: fy, rx: frontW, ry: frontH, depthOffset: 4, baseHeat: frontHeat },
            state, noise, params
          );
        }

        layers.shadeCloudBuffers(out, buffers, currentFlow, t, lean, noise);
      }

      // 3. 火の粉・煤・終盤の霧散粒子
      layers.renderFlecks(out, particles, t, lean, params);

      return out;
    }

    return {
      palette,
      frame,
    };
  }

  return {
    id: 'grenade',
    name: 'グレネード系',
    description: '地面からの鋭い閃光に続いて二段の火球が巻き上がり、煙に包まれて消える爆発',
    canvas: {
      width: WIDTH,
      height: HEIGHT,
      displayWidth: DISPLAY_WIDTH,
    },
    frames: TIMELINE_POSES.length,
    fps: FPS,
    previewFrame: PREVIEW_FRAME,
    defaultSeed: DEFAULT_SEED,
    parameters: PARAMETERS,
    presets: PRESETS,
    resolvePalette: resolveGrenadePalette,
    create: createGrenadeInstance,
  };
});
