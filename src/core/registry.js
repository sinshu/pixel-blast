/**
 * 爆発ジェネレーターのレジストリ。
 *
 * 将来的に「グレネード系」以外の異なる生成手順（例: 空中爆発、ビーム着弾、水柱など）を
 * 追加するときは、共通インターフェースに沿った定義オブジェクトを作って
 * `register(definition)` に登録するだけで、UI・プリセット・テスト基盤と自動的に連携できます。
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
    root.PixelBlast.registry = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math) => {
  'use strict';
  const { clamp } = math;

  function createRegistry() {
    const types = new Map();
    let defaultTypeId = null;

    /**
     * 新しい爆発タイプを登録します。
     *
     * 必須プロパティ:
     * - id: string              一意な識別子 (例: 'grenade')
     * - name: string            表示名 (例: 'グレネード系')
     * - canvas: { width, height, displayWidth? }
     * - frames: number          総フレーム数
     * - fps: number             基準フレームレート
     * - parameters: Array       UI/バリデーション用パラメータ定義
     * - presets: Array          プリセット定義（先頭がデフォルト）
     * - resolvePalette(params)  パラメータからパレット配列を生成
     * - create(seed, params)    フレーム生成インスタンスを作成
     */
    function register(definition) {
      if (!definition || typeof definition.id !== 'string' || !definition.id) {
        throw new Error('Explosion type definition requires a non-empty string "id".');
      }
      if (typeof definition.create !== 'function') {
        throw new Error(`Explosion type "${definition.id}" must provide a create(seed, params) function.`);
      }
      if (typeof definition.resolvePalette !== 'function') {
        throw new Error(`Explosion type "${definition.id}" must provide a resolvePalette(params) function.`);
      }
      if (!definition.canvas || !definition.canvas.width || !definition.canvas.height) {
        throw new Error(`Explosion type "${definition.id}" must provide canvas { width, height }.`);
      }

      const normalized = {
        previewFrame: 0,
        defaultSeed: 43456,
        description: '',
        parameters: [],
        presets: [],
        ...definition,
        canvas: {
          displayWidth: definition.canvas.width,
          ...definition.canvas,
        },
      };

      types.set(normalized.id, normalized);
      if (defaultTypeId === null) {
        defaultTypeId = normalized.id;
      }
      return normalized;
    }

    function getDefaultTypeId() {
      return defaultTypeId;
    }

    function getType(typeId = defaultTypeId) {
      const id = typeId || defaultTypeId;
      const def = types.get(id);
      if (!def) {
        throw new Error(`Unknown explosion type: "${id}".`);
      }
      return def;
    }

    function listTypes() {
      return Array.from(types.values());
    }

    /** 指定タイプのパラメータ定義から初期値オブジェクトを生成します。 */
    function getDefaultParams(typeId = defaultTypeId) {
      const def = getType(typeId);
      const defaults = {};
      for (const spec of def.parameters) {
        defaults[spec.key] = spec.default;
      }
      return defaults;
    }

    /** 指定タイプのプリセット一覧を返します。 */
    function getPresets(typeId = defaultTypeId) {
      return getType(typeId).presets;
    }

    /** 指定タイプの特定プリセットを取得します（見つからない場合は null）。 */
    function getPreset(typeId, presetId) {
      if (!presetId) return null;
      return getPresets(typeId).find((preset) => preset.id === presetId) || null;
    }

    /**
     * パラメータオブジェクトをスキーマに従って型変換・範囲クランプします。
     * スキーマ外の補助オプション（例: paletteOverride）はそのまま引き継ぎます。
     */
    function normalizeParams(typeId, rawParams = {}) {
      const def = getType(typeId);
      const result = {};

      for (const spec of def.parameters) {
        const incoming = rawParams[spec.key];
        if (spec.type === 'range' || spec.type === 'number') {
          const fallback = spec.default;
          const numeric = typeof incoming === 'number' && Number.isFinite(incoming)
            ? incoming
            : (incoming !== undefined && Number.isFinite(Number(incoming)) ? Number(incoming) : fallback);
          let value = numeric;
          if (typeof spec.min === 'number' && typeof spec.max === 'number') {
            value = clamp(value, spec.min, spec.max);
          }
          if (typeof spec.step === 'number' && spec.step > 0) {
            // 浮動小数誤差を抑えてステップ単位に揃える
            const decimals = (String(spec.step).split('.')[1] || '').length;
            value = Number((Math.round(value / spec.step) * spec.step).toFixed(decimals));
            if (typeof spec.min === 'number' && typeof spec.max === 'number') {
              value = clamp(value, spec.min, spec.max);
            }
          }
          result[spec.key] = value;
        } else if (spec.type === 'select') {
          const valid = (spec.options || []).some((opt) => opt.value === incoming);
          result[spec.key] = valid ? incoming : spec.default;
        } else {
          result[spec.key] = incoming !== undefined ? incoming : spec.default;
        }
      }

      // プリセットや呼び出し側がカスタムパレット配列を直接指定した場合に引き継ぐ
      if (Array.isArray(rawParams.paletteOverride)) {
        result.paletteOverride = rawParams.paletteOverride.slice();
      }
      return result;
    }

    /**
     * 初期値 → プリセット値 → 個別パラメータの順にマージして正規化します。
     */
    function resolveParams(typeId, options = {}) {
      const defaults = getDefaultParams(typeId);
      const preset = options.preset ? getPreset(typeId, options.preset) : null;
      if (options.preset && !preset) {
        throw new Error(`Unknown preset "${options.preset}" for explosion type "${typeId}".`);
      }
      const merged = {
        ...defaults,
        ...(preset ? preset.params : null),
        ...(options.params || null),
      };
      return normalizeParams(typeId, merged);
    }

    /**
     * 指定タイプ・設定に対するカラーパレットを返します。
     * 色関連パラメータのみを変更した際の高速再描画に使えます。
     */
    function resolvePalette(typeId = defaultTypeId, options = {}) {
      const def = getType(typeId);
      const params = resolveParams(def.id, options);
      return def.resolvePalette(params);
    }

    /**
     * 指定タイプの爆発ジェネレーターインスタンスを生成します。
     *
     * @param {string} [typeId] - 爆発タイプID（省略時はデフォルトタイプ）
     * @param {object} [options]
     * @param {number} [options.seed] - 乱数シード
     * @param {string} [options.preset] - プリセットID
     * @param {object} [options.params] - 個別上書きパラメータ
     */
    function create(typeId = defaultTypeId, options = {}) {
      const def = getType(typeId);
      const seed = typeof options.seed === 'number' && Number.isFinite(options.seed)
        ? (options.seed >>> 0)
        : def.defaultSeed;
      const params = resolveParams(def.id, options);
      const instance = def.create(seed, params);
      const palette = instance.palette || def.resolvePalette(params);

      return {
        type: def.id,
        seed,
        params,
        width: def.canvas.width,
        height: def.canvas.height,
        displayWidth: def.canvas.displayWidth,
        frames: def.frames,
        fps: def.fps,
        previewFrame: def.previewFrame,
        palette,
        frame: instance.frame,
      };
    }

    return {
      register,
      getDefaultTypeId,
      getType,
      listTypes,
      getDefaultParams,
      getPresets,
      getPreset,
      normalizeParams,
      resolveParams,
      resolvePalette,
      create,
    };
  }

  // アプリ全体で共有するデフォルトレジストリも同時に提供
  const defaultRegistry = createRegistry();

  return {
    createRegistry,
    ...defaultRegistry,
  };
});
