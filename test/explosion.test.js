const { test } = require('node:test');
const assert = require('node:assert/strict');
const Explosion = require('../explosion.js');
const { createRegistry } = require('../src/core/registry.js');
const { create, width, height, palette, frames, fps } = Explosion;

/** フレームの全ピクセルが有効なパレット番号かつ外周 1px の内側に収まっていることを検証する。 */
function assertFrameWithinBounds(data, w, h, palLength) {
  assert.equal(data.length, w * h);
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0) continue;
    assert.ok(c < palLength, `palette index ${c} out of range (${palLength})`);
    assert.ok(
      i >= w && i < data.length - w && i % w > 0 && i % w < w - 1,
      `pixel (${i % w}, ${Math.floor(i / w)}) touched outer 1px border`
    );
  }
}

test('seeking between different poses reproduces every pixel', () => {
  const generator = create(43456);
  const before = generator.frame(15);
  generator.frame(36);
  assert.deepEqual(generator.frame(15), before);
  assert.deepEqual(create(43456).frame(15), before);
  assert.notDeepEqual(create(43457).frame(15), before);
});

test('a direct jump to the smoke replays the same flow as sequential playback', () => {
  const player = create(43456);
  const scrub = create(43456);
  const smoke = scrub.frame(36);
  const fire = scrub.frame(12);
  for (let i = 0; i <= 36; i++) {
    const frame = player.frame(i);
    if (i === 12) assert.deepEqual(frame, fire);
    if (i === 36) assert.deepEqual(frame, smoke);
  }
  assert.deepEqual(scrub.frame(36), smoke);
});

test('sprites stay inside the canvas and go from flash to smoke to empty', () => {
  assert.equal(fps, 30);
  for (const seed of [43456, 0, 0xffffffff]) {
    const generator = create(seed);
    const states = [];
    for (let f = 0; f < frames; f++) {
      const data = generator.frame(f);
      assertFrameWithinBounds(data, width, height, palette.length);
      const counts = Array(palette.length).fill(0);
      for (let i = 0; i < data.length; i++) {
        if (data[i] !== 0) counts[data[i]]++;
      }
      const sum = (a, b) => a + b;
      states.push({
        smoke: counts.slice(1, 7).reduce(sum),
        fire: counts.slice(7).reduce(sum),
        white: counts[15],
      });
    }
    assert.ok(states[8].white > 500);
    assert.ok(states[14].fire > 4000);
    assert.ok(states[28].fire > 100 && states[28].smoke > 100);
    assert.ok(states[36].smoke > 2000 && states[36].fire === 0);
    assert.ok(states[46].smoke > 0 && states[46].smoke < states[36].smoke);
    assert.deepEqual(states.at(-1), { smoke: 0, fire: 0, white: 0 });
  }
});

test('grenade classic preset reproduces the default explosion identically', () => {
  const types = Explosion.listTypes();
  assert.ok(types.some((t) => t.id === 'grenade' && t.name === 'グレネード系'));

  const compat = Explosion.create(43456);
  const classic = Explosion.createByType('grenade', { seed: 43456, preset: 'classic' });
  assert.deepEqual(classic.palette, palette);
  for (const f of [0, 8, 14, 28, 36, 51]) {
    assert.deepEqual(classic.frame(f), compat.frame(f));
  }
});

test('all grenade presets produce valid sprites and distinct palettes/shapes', () => {
  const presets = Explosion.getPresets('grenade');
  assert.ok(presets.length >= 5);

  const palettes = new Set();
  for (const preset of presets) {
    const gen = Explosion.createByType('grenade', { seed: 43456, preset: preset.id });
    assert.equal(gen.palette.length, 16);
    assert.equal(gen.palette[0], null);
    palettes.add(gen.palette.join(','));

    for (const f of [0, 8, 14, 28, 36, 51]) {
      assertFrameWithinBounds(gen.frame(f), gen.width, gen.height, gen.palette.length);
    }
    // 最終コマは必ず空になる
    const last = gen.frame(gen.frames - 1);
    assert.equal(last.reduce((acc, v) => acc + v, 0), 0);
  }
  assert.ok(palettes.size >= 4, 'presets should offer visually distinct color palettes');
});

test('color parameters only alter palette while preserving simulation indices and white core', () => {
  const base = Explosion.createByType('grenade', { seed: 43456, preset: 'classic' });
  const recolored = Explosion.createByType('grenade', {
    seed: 43456,
    preset: 'classic',
    params: { fireHue: 185, fireSaturation: 1.2, smokeHue: 170, smokeLightness: -0.15 },
  });

  // パレットインデックス（形状シミュレーション結果）は完全一致
  assert.deepEqual(recolored.frame(14), base.frame(14));
  // パレット色は変化しつつ、透明(0)と白熱ハイライト(15)は保持される
  assert.notDeepEqual(recolored.palette, base.palette);
  assert.equal(recolored.palette[0], null);
  assert.equal(recolored.palette[15], '#f8f8f8');
});

test('extreme shape parameters stay safely inside canvas bounds and clamp out-of-range inputs', () => {
  const normalized = Explosion.normalizeParams('grenade', {
    scale: 99,
    intensity: -99,
    turbulence: 99,
    sparks: 99,
    wind: 99,
    fireHue: 999,
  });
  assert.equal(normalized.scale, 1.15);
  assert.equal(normalized.intensity, -2);
  assert.equal(normalized.turbulence, 1.6);
  assert.equal(normalized.sparks, 2);
  assert.equal(normalized.wind, 1.5);
  assert.equal(normalized.fireHue, 180);

  const extremeCases = [
    { scale: 1.15, intensity: 2.0, turbulence: 1.6, sparks: 2.0, wind: 1.5 },
    { scale: 1.15, intensity: -2.0, turbulence: 1.6, sparks: 2.0, wind: -1.5 },
    { scale: 0.65, intensity: -2.0, turbulence: 0.5, sparks: 0.0, wind: 0.0 },
  ];

  for (const params of extremeCases) {
    const gen = Explosion.createByType('grenade', { seed: 12345, params });
    for (const f of [0, 5, 8, 14, 24, 36, 46, 51]) {
      assertFrameWithinBounds(gen.frame(f), gen.width, gen.height, gen.palette.length);
    }
  }
});

test('registry supports registering completely different explosion generator types', () => {
  const customRegistry = createRegistry();
  customRegistry.register({
    id: 'airburst',
    name: '空中爆発（テスト用）',
    description: '別サイズ・別フレーム数のダミージェネレーター',
    canvas: { width: 64, height: 64 },
    frames: 12,
    fps: 24,
    previewFrame: 3,
    defaultSeed: 7,
    parameters: [
      { key: 'radius', label: '半径', group: 'shape', type: 'range', min: 4, max: 20, step: 1, default: 10, affects: 'simulation' },
    ],
    presets: [
      { id: 'small', name: '小', params: { radius: 8 } },
      { id: 'large', name: '大', params: { radius: 18 } },
    ],
    resolvePalette: () => [null, '#ffffff', '#ff8800'],
    create(seed, params) {
      return {
        frame(index) {
          const out = new Uint8Array(64 * 64);
          if (index < 11) {
            const r = Math.min(params.radius, index + 2);
            out[32 * 64 + 32 + r] = 1;
          }
          return out;
        },
      };
    },
  });

  assert.equal(customRegistry.getDefaultTypeId(), 'airburst');
  assert.equal(customRegistry.listTypes().length, 1);

  const small = customRegistry.create('airburst', { preset: 'small' });
  assert.equal(small.width, 64);
  assert.equal(small.height, 64);
  assert.equal(small.frames, 12);
  assert.equal(small.fps, 24);
  assert.equal(small.params.radius, 8);
  assert.equal(small.frame(10)[32 * 64 + 32 + 8], 1);
  assert.equal(small.frame(11).reduce((a, b) => a + b, 0), 0);
});
