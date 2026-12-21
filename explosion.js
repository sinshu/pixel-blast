/**
 * Pixel Blast 爆発ジェネレーターの公開ファサード＆エントリポイント。
 *
 * - 新 API（複数爆発タイプ・プリセット・パラメータ対応）:
 *   - Explosion.listTypes()
 *   - Explosion.getType(typeId)
 *   - Explosion.getPresets(typeId)
 *   - Explosion.resolveParams(typeId, { preset, params })
 *   - Explosion.resolvePalette(typeId, { preset, params })
 *   - Explosion.createByType(typeId, { seed, preset, params })
 *   - Explosion.register(definition)
 *
 * - 後方互換 API（従来の単一爆発呼び出しもそのまま利用可能）:
 *   - Explosion.create(seed, options)
 *   - Explosion.width / height / palette / frames / fps
 */
((root, factory) => {
  const isNode = typeof module !== 'undefined' && module.exports;
  let registry;
  if (isNode) {
    registry = require('./src/core/registry.js');
    // 組み込みジェネレーターを読み込んでレジストリへ登録
    require('./src/generators/grenade/index.js');
  } else {
    registry = root.PixelBlast && root.PixelBlast.registry;
  }

  const api = factory(registry);
  if (isNode) {
    module.exports = api;
  } else {
    root.Explosion = api;
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.Explosion = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (registry) => {
  'use strict';

  const defaultType = registry.getType();
  const defaultPalette = registry.resolvePalette(defaultType.id);

  /**
   * 後方互換の create(seed, options) ラッパー。
   * - `Explosion.create(43456)` -> グレネード系クラシック（従来と完全互換）
   * - `Explosion.create(43456, { type: 'grenade', preset: 'plasma', params: { scale: 0.9 } })`
   * - `Explosion.create({ type: 'grenade', seed: 43456, preset: 'napalm' })`
   */
  function create(seedOrOptions, options = {}) {
    if (seedOrOptions && typeof seedOrOptions === 'object') {
      const { type, ...rest } = seedOrOptions;
      return registry.create(type, rest);
    }
    const { type, ...rest } = options || {};
    return registry.create(type, { ...rest, seed: seedOrOptions });
  }

  return {
    // 後方互換メタデータ（デフォルトタイプ: グレネード系）
    width: defaultType.canvas.width,
    height: defaultType.canvas.height,
    palette: defaultPalette,
    frames: defaultType.frames,
    fps: defaultType.fps,

    // 互換 + 拡張ファクトリ
    create,
    createByType: registry.create,

    // レジストリ操作 API（将来の新規タイプ追加や UI 連携向け）
    registry,
    register: registry.register,
    getDefaultTypeId: registry.getDefaultTypeId,
    getType: registry.getType,
    listTypes: registry.listTypes,
    getPresets: registry.getPresets,
    getPreset: registry.getPreset,
    getDefaultParams: registry.getDefaultParams,
    normalizeParams: registry.normalizeParams,
    resolveParams: registry.resolveParams,
    resolvePalette: registry.resolvePalette,
  };
});
