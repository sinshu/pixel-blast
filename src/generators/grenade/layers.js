/**
 * グレネード系爆発の各描画レイヤーとソフト Z バッファ合成。
 *
 * 描画パイプラインの全体像:
 * 1. ignition (t < 6.6)      : 地面の衝撃ボウルと鋭い白熱ジェットを直接描画
 * 2. plume (5.25 <= t < 28)  : 着火点と上部火球をつなぐ炎・煙の柱を深度バッファへ合成
 * 3. cloud (6 <= t < 30)     : 奥の冠火球 (crown) と手前の突き上げ火球 (surge) を深度バッファへ合成
 * 4. shadeClouds             : 深度勾配(輪郭・遮蔽) + 流体皺 + 温度/冷却判定で 16 色へ減色
 * 5. flecks                  : 火の粉・上昇する煤・終盤の霧散粒子を空きピクセルへ描画
 */
((root, factory) => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const math = isNode ? require('../../core/math.js') : root.PixelBlast.math;
  const config = isNode ? require('./config.js') : root.PixelBlast.grenadeConfig;
  const api = factory(math, config);
  if (isNode) {
    module.exports = api;
  } else {
    root.PixelBlast = root.PixelBlast || {};
    root.PixelBlast.grenadeLayers = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math, config) => {
  'use strict';

  const { clamp, mix, smoothstep, sampleCurve } = math;
  const {
    WIDTH,
    HEIGHT,
    FLOOR_Y,
    SMOKE_COLOR_START,
    SMOKE_COLOR_COUNT,
    FIRE_COLOR_START,
    FIRE_COLOR_COUNT,
    getHeadY,
    getFrontY,
  } = config;

  const HALF_WIDTH = WIDTH / 2;
  const SAFE_MAX_X = HALF_WIDTH - 2; // 外周 1px の余白を常に確保
  const EMPTY_DEPTH = -100;
  const BASE_PARTICLE_COUNT = 360;

  /** 連続値 (0..8) を炎パレット番号 (7..15) に量子化します。 */
  function toFireIndex(value) {
    return FIRE_COLOR_START + clamp(Math.round(value), 0, FIRE_COLOR_COUNT - 1);
  }

  /** 連続値 (0..5) を煙パレット番号 (1..6) に量子化します。 */
  function toSootIndex(value) {
    return SMOKE_COLOR_START + clamp(Math.round(value), 0, SMOKE_COLOR_COUNT - 1);
  }

  /**
   * 雲・火柱レイヤーを合成するためのソフト Z バッファを作成します。
   * 単純な手前上書きではなく、奥行き差 24 の範囲で滑らかに重なりを混ぜることで、
   * 2 段の火球や火柱の境目が不自然に切り抜かれず、熱や陰影を交換しながら融合します。
   */
  function createLayerBuffers() {
    const pixelCount = WIDTH * HEIGHT;
    const depth = new Float32Array(pixelCount);
    const tone = new Float32Array(pixelCount);
    const temperature = new Float32Array(pixelCount);
    const cooling = new Float32Array(pixelCount);
    const curls = new Float32Array(pixelCount);

    function clear() {
      depth.fill(EMPTY_DEPTH);
    }

    function deposit(index, z, light, heat, cold, curl) {
      const prevDepth = depth[index];
      const weight = clamp(0.5 + (z - prevDepth) / 24);
      if (weight === 0) return;

      // smooth max の補正項 (+12 * w * (1 - w)) により、重なり部分でわずかに膨らむ
      depth[index] = mix(prevDepth, z, weight) + 12 * weight * (1 - weight);
      tone[index] = mix(tone[index], light, weight);
      temperature[index] = mix(temperature[index], heat, weight);
      cooling[index] = mix(cooling[index], cold, weight);
      curls[index] = mix(curls[index], curl, weight);
    }

    return {
      depth,
      tone,
      temperature,
      cooling,
      curls,
      clear,
      deposit,
    };
  }

  /**
   * 基準レイアウトからシード固有の親ローブ・子ローブ群を構築します。
   * index > 0 の親ローブには、モコモコした輪郭を作る 3 つの子ローブを付与します。
   */
  function buildCloudBank(random, layout) {
    const signed = () => 2 * random() - 1;
    return layout.map(([x, y, rx, ry, z, heat], index) => {
      const scale = 1 + 0.095 * signed();
      const phase = random() * 6.28;
      const children = [];
      if (index > 0) {
        for (let i = 0; i < 3; i++) {
          const angle = phase + i * 2.09 + signed() * 0.44;
          children.push({
            x: Math.cos(angle),
            y: Math.sin(angle),
            r: 0.42 + random() * 0.27,
            phase: random() * 6.28,
            birth: 13 + signed() * 3,
          });
        }
      }
      return {
        x: x + signed() * 2.2,
        y: y + signed() * 2.2,
        rx: rx * scale,
        ry: ry * scale,
        z: z + signed() * 1.2,
        heat: heat + signed() * 0.5,
        phase,
        children,
      };
    });
  }

  /**
   * 火の粉・煤用のパーティクル配列を構築します。
   * 基準の 360 粒を常に同じ順序で乱数消費してから増減させることで、
   * sparks=1.0 のときにシード再現性を保ちます。
   */
  function buildParticles(random, sparkMultiplier = 1) {
    const signed = () => 2 * random() - 1;
    const makeParticle = () => ({
      u: signed(),
      v: random(),
      w: random(),
      drift: signed(),
      life: random(),
    });

    const baseParticles = Array.from({ length: BASE_PARTICLE_COUNT }, makeParticle);
    const targetCount = Math.max(0, Math.round(BASE_PARTICLE_COUNT * sparkMultiplier));
    if (targetCount <= BASE_PARTICLE_COUNT) {
      return baseParticles.slice(0, targetCount);
    }
    for (let i = BASE_PARTICLE_COUNT; i < targetCount; i++) {
      baseParticles.push(makeParticle());
    }
    return baseParticles;
  }

  /**
   * 時刻 t における各ローブ（親＋子）のローカル空間位置・半径を計算します。
   * 中央のローブほど早く上昇し、上端に達すると左右外側へ回転しながら巻き戻ります。
   */
  function computeBankLobes(t, bank, isSurge, roll) {
    const puffs = [];
    const expansion = smoothstep(6, 14, t);
    const smoke = smoothstep(15, 21, t);
    const separate = smoothstep(21, 29, t);
    const rollElapsed = Math.max(0, t - 10.5) * smoothstep(10.5, 15.5, t);

    for (const parent of bank) {
      const phase = parent.phase + t * 0.42;
      const side = parent.x < 0 ? -1 : 1;
      const orbitAngle = side * (0.243 + 0.047 * Math.cos(parent.phase) + 0.12 * roll * side) * rollElapsed;

      const relX = parent.x - side * 13;
      const relY = (parent.y + (isSurge ? 4 : -3)) * 0.76;
      const swing = parent.z < -11
        ? 0
        : 0.76 - 0.47 * smoothstep(9, 20, Math.hypot(relX, relY));

      const cosA = Math.cos(orbitAngle) - 1;
      const sinA = Math.sin(orbitAngle);
      const orbitX = (relX * cosA - relY * sinA) * swing;
      const orbitY = (relY * cosA + relX * sinA) * swing;

      const x = parent.x * (0.88 + 0.12 * expansion + 0.13 * separate) + 2.16 * Math.cos(phase) + orbitX;
      const y = (parent.y + 1.26 * orbitY) * (1 - separate * 0.19) + 2.04 * Math.sin(phase)
        + (isSurge ? -1 : 1) * (expansion - 0.5) * 3;
      const z = parent.z + 3 * Math.sin(phase - 1);

      const radiusScale = 1.04 + 0.102 * Math.cos(phase) - separate * (0.4 + 0.17 * Math.sin(phase));
      const rx = parent.rx * radiusScale;
      const ry = parent.ry * radiusScale * (1 + separate * 0.41);
      const rz = (rx + ry) * 0.46;

      puffs.push({
        x, y, z,
        ix: 1 / rx,
        iy: 1 / ry,
        rz,
        heat: parent.heat,
        small: false,
      });

      for (const child of parent.children) {
        const swell = smoothstep(child.birth - 3, child.birth + 5, t);
        const childAngle = child.phase + t * 0.54;
        const orbit = 0.41 + 0.14 * Math.sin(childAngle) + 0.09 * smoke;
        const r = child.r * (0.83 + 0.17 * swell);

        puffs.push({
          x: x + rx * (child.x * orbit + Math.sin(childAngle) * 0.13),
          y: y + ry * (child.y * orbit + Math.cos(childAngle) * 0.13),
          z: z + rz * (0.17 + 0.38 * swell + 0.12 * Math.sin(childAngle)),
          ix: 1 / (rx * r),
          iy: 1 / (ry * r),
          rz: rz * r,
          heat: parent.heat,
          small: true,
        });
      }
    }

    return puffs;
  }

  /**
   * 1 つの火球バンク（crown または surge）をソフト Z バッファへ描画します。
   * ローカル座標を大きな主渦・左右の小渦・3 段階ノイズで歪めてから
   * メタボール状の楕円体群を合成します。
   */
  function renderCloudBank(buffers, flow, bank, isSurge, placement, state, noise, params) {
    const { t, cx, cy, rx, ry, depthOffset, baseHeat } = placement;
    const { mirror, roll } = state;
    const { density, heat: heatMap } = flow;

    const puffs = computeBankLobes(t, bank, isSurge, roll);
    const smoke = smoothstep(12.5, 19, t);
    const softness = 0.7 + 1.8 * smoke;
    const nominalWidth = isSurge ? 28 : 31;
    const scaleX = nominalWidth / rx;
    const scaleY = 28 / ry;

    const spin = isSurge
      ? sampleCurve(t, [5, -0.75, 9, 0.35, 13, 1.6, 15, 1.85, 18, 0.26, 23, -0.25])
      : -1.05 * Math.sin((t - 6) * 0.26);

    const fade = smoothstep(21, 30, t);
    const top = Math.max(1, Math.floor(cy - ry * 1.48));
    const bottom = Math.min(FLOOR_Y, Math.ceil(cy + ry * 1.48));
    const radius = Math.ceil(rx * 1.44 + Math.abs(cx));
    const minX = Math.max(-SAFE_MAX_X, -radius);
    const maxX = Math.min(SAFE_MAX_X, radius);

    const twistX = 4 * Math.sin(t * 0.36) + roll * 12;
    const twistY = isSurge ? 4 - (t - 10) * 1.4 : 11;
    const turbulence = (1 + 0.6 * fade) * (isSurge ? 1.25 : 1.06) * params.turbulence;
    const eddyStrength = (isSurge ? 2.35 : 1.55) * (1 - 0.71 * smoke) * (0.7 + 0.3 * params.turbulence);
    const leftSpin = eddyStrength * (0.74 + 0.38 * Math.sin(t * 0.74 - 1));
    const rightSpin = -eddyStrength * (0.74 + 0.38 * Math.sin(t * 0.74 + 1));
    const leftY = 9 - 4 * Math.sin(t * 0.5 - 1);
    const rightY = 9 - 4 * Math.sin(t * 0.5 + 1);

    const heatBoost = params.intensity * 1.15;
    const coolingBias = -params.intensity * 0.65;

    for (let y = top; y <= bottom; y++) {
      const v = (y - cy) * scaleY;
      const underMask = smoothstep(-10, 22, v);
      const curlWeight = (isSurge ? smoothstep(-10, 24, v) : smoothstep(4, 26, v) * 0.8)
        * (1 - smoothstep(14, 18, t));
      const rowOffset = y * WIDTH + HALF_WIDTH;

      for (let x = minX; x <= maxX; x++) {
        const u = (x - cx) * mirror * scaleX;
        if (u * u + v * v > 1680) continue;

        const idx = rowOffset + x;
        const mass = density[idx];
        const fuel = heatMap[idx];

        // 1. 大きな主渦で雲全体をねじる
        const du = u - twistX + (1.2 + 1.55 * smoke) * mass;
        const dv = v - twistY + (1.1 + 1.45 * smoke) * fuel;
        const vortexWeight = Math.max(0, 1 - (du * du + dv * dv) / (isSurge ? 780 : 620));
        const angle = spin * vortexWeight * vortexWeight + roll * 0.36;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        let a = twistX + du * ca - dv * sa;
        let b = twistY + dv * ca + du * sa;

        // 2. 左右の対渦で巻き込みの皺を作る
        const qx = a < 0 ? a + 15 : a - 15;
        const qy = b - (a < 0 ? leftY : rightY);
        const eddy = Math.max(0, 1 - (qx * qx + qy * qy) / 260);
        const phi = eddy * eddy * (a < 0 ? leftSpin : rightSpin);
        a += qx * (Math.cos(phi) - 1) - qy * Math.sin(phi);
        b += qy * (Math.cos(phi) - 1) + qx * Math.sin(phi);

        // 3. 3 オクターブのノイズで輪郭をモコモコに歪める
        const nx = a + 2.6 * fuel + 1.45 * Math.sin(t * 0.56);
        const ny = b + 2.65 * mass + 1.5 * Math.cos(t * 0.56);
        const large = noise(nx * 0.112, ny * 0.112);
        const fine = noise(nx * 0.43, ny * 0.43);
        const grain = noise(nx * 0.83, ny * 0.83);
        const px = a + turbulence * (large * 1.95 + fine * 0.72 + grain * 0.31);
        const py = b + turbulence * (
          noise(nx * 0.13, ny * 0.13 + 60) * 1.94
          + noise(nx * 0.39 + 42, ny * 0.39) * 0.82
          + grain * 0.22
        );

        // 4. 全ローブを走査してソフト Z ブレンドで立体形状を合成
        let bestZ = EMPTY_DEPTH;
        let lum = 0;
        let lobeTemp = 0;
        let cover = 0;

        for (let k = 0; k < puffs.length; k++) {
          const puff = puffs[k];
          const dx = (px - puff.x) * puff.ix;
          if (dx < -1 || dx > 1) continue;
          const dy = (py - puff.y) * puff.iy;
          const sq = 1 - dx * dx - dy * dy;
          if (sq <= 0) continue;

          const nz = Math.sqrt(sq);
          const z = puff.z + nz * puff.rz - 8 * (1 - nz) ** 4;
          const blend = clamp(0.5 + (z - bestZ) / (2 * softness));
          if (!blend) continue;

          bestZ = mix(bestZ, z, blend) + softness * blend * (1 - blend);
          // 左上からの仮想光源に対する法線ライティング
          const normal = nz * 0.87 - dy * 0.39 - dx * mirror * 0.25;
          lum = mix(lum, normal - (puff.small ? 0.04 : 0), blend);
          lobeTemp = mix(lobeTemp, puff.heat, blend);
          cover = mix(cover, nz, blend);
        }

        if (bestZ === EMPTY_DEPTH) continue;

        const z = depthOffset + bestZ + 0.85 * large + 0.32 * fine - 6 * (1 - cover) ** 2;
        const ripple = noise(px * 0.22 + 31, py * 0.22 + t * 0.19);
        const surfaceShade = 0.09 * large + 0.123 * ripple + 0.085 * fine + 0.047 * grain;
        const light = lum + surfaceShade - v * 0.003;
        const warmth = baseHeat + heatBoost + lobeTemp + 0.58 * ripple
          - underMask * (isSurge ? 1.53 : 1.26)
          + (isSurge ? 0.66 * vortexWeight : 0);
        const cold = t + 0.65 + coolingBias - (isSurge ? 0.6 : 0)
          + 0.55 * large + 0.3 * fine - lobeTemp
          + (isSurge ? 0.078 * v : -0.042 * v)
          - (isSurge ? 1.24 * vortexWeight : 0);

        buffers.deposit(idx, z, light, warmth, cold, curlWeight);
      }
    }
  }

  /**
   * 合成済み深度・温度バッファを陰影付けし、16 色パレットインデックスに減色します。
   */
  function shadeCloudBuffers(out, buffers, flow, t, lean, noise) {
    const { depth, tone, temperature, cooling, curls } = buffers;
    const { density, heat: heatMap } = flow;

    const decay = smoothstep(22.9, 30, t);
    const overbright = sampleCurve(t, [7, 0, 9.5, 0.58, 12, 0.86, 15, 1.2, 17, 0.35, 19, 0]);
    const embers = smoothstep(16.2, 20.5, t);
    const gas = smoothstep(12.4, 18.4, t);
    const cy = getHeadY(t);
    const front = getFrontY(t);
    const draft = smoothstep(5.6, 8.4, t) * (1 - smoothstep(13, 16.6, t));
    const phase = 0.8 * t;
    const wind = lean * smoothstep(6, 24, t);

    // 外周 2px の安全マージンを保ち、近傍参照 (i±2, i±2*width) での行跨ぎを防ぐ
    for (let y = 2; y < HEIGHT - 2; y++) {
      const rowOffset = y * WIDTH + HALF_WIDTH;
      for (let x = -SAFE_MAX_X; x <= SAFE_MAX_X; x++) {
        const idx = rowOffset + x;
        const z = depth[idx];
        if (z < -90) continue;

        // 4 近傍の深度差から、ドット絵らしい輪郭・遮蔽・リムのインキングを計算
        const left = depth[idx - 1];
        const right = depth[idx + 1];
        const up = depth[idx - WIDTH];
        const down = depth[idx + WIDTH];
        const isEdge = Math.min(left, right, up, down) < -90;
        const occlusion = clamp((Math.max(left, right, up, down) - z - 1.1) * 0.24);
        const rim = clamp((z - Math.min(left, right, up, down) - 2) * 0.14);
        const ink = isEdge ? 0.57 : (0.3 * rim + 0.58 * occlusion) * (1 - 0.4 * gas);

        // 移流場の密度勾配から、煙の巻き上がり皺 (fold) の明暗を計算。
        // 冷めて煙になるほど、元の丸いローブ陰影から流体由来の皺陰影へ移行する
        const d = density[idx];
        const fuel = heatMap[idx];
        const dx = density[idx + 2] - density[idx - 2];
        const dy = density[idx + 2 * WIDTH] - density[idx - 2 * WIDTH];
        const fold = 0.4 * dx + 0.64 * dy;
        const body = 0.59 - 0.004 * (y - cy) - 0.00029 * x * x;
        const wrinkle = noise(x * 0.31 + 1.7 * d, y * 0.26 + 1.7 * fuel);
        const vapor = body + 0.52 * d + 0.29 * fuel + 1.14 * fold + 0.125 * wrinkle;
        const shaded = mix(tone[idx], vapor, 0.07 + 0.46 * gas) - ink;

        // 煙の明るさレベルと炎の発光強度を計算
        const cold = cooling[idx] + 1.7 * embers - 1.47 * fuel + 0.65 * d;
        const sootLevel = smoothstep(14.7, 19.7, cold);
        let smoke = -0.07 + 5.25 * shaded - 2.08 * (1 - sootLevel) - 3.25 * decay;
        smoke -= 1.13 * smoothstep(front + 2, front + 31, y);

        let glow = temperature[idx] + 5.45 * shaded - overbright - 1.65 * embers;
        const filament = Math.abs(fuel + 0.28 * d + 0.37 * fold + 0.35 * wrinkle);
        glow += (0.62 + 0.55 * gas) * d + 1.06 * fuel;
        glow += curls[idx] * (2.5 - 7.9 * filament + 1.8 * fold + wrinkle);

        // 突き上げ期の暗い下側を貫く熱い炎の筋 (vein) を重ねる
        if (draft > 0 && y > cy && !isEdge) {
          const u = x - wind + 3.7 * d + 4.6 * fuel;
          const v = y - front - 3.5 * fold;
          const veinStrength = draft * smoothstep(-14, 14, v) * (1 - smoothstep(37, 56, v));
          const warp = noise(u * 0.13 + phase, v * 0.12 + fuel);
          const vein = noise(u * 0.19 + 0.7 * warp, v * 0.069 + 0.78 * d);
          const flare = 7.05 - 10 * Math.abs(vein + 0.17 * wrinkle) + 0.95 * warp
            - Math.abs(u) * 0.1 - 0.32 * smoothstep(9, 15, t) * (t - 8);
          glow = mix(glow, Math.max(glow, flare), veinStrength);
        }

        const isBurning = cold < 15.2
          ? glow > -1.45
          : cold < 17.85 && glow > (cold - 15.2) * 0.57;
        let colorIndex = isBurning ? toFireIndex(glow) : toSootIndex(smoke);

        // 終盤 (t > 21) は雲の隙間から穴が開きながら霧散していく
        if (t > 21) {
          const erosion = 0.55 * d + 0.42 * fuel
            + 0.28 * noise(x * 0.33 + d, y * 0.33 + fuel)
            + 0.22 * noise(x * 0.89 + fuel, y * 0.89 + d)
            + 0.28 * shaded;
          const threshold = 2 * decay - 1.08 + (y - 24) * 0.008;
          if (erosion < threshold) continue;
          if (erosion < threshold + 0.15) colorIndex = SMOKE_COLOR_START;
        }

        out[idx] = colorIndex;
      }
    }
  }

  /**
   * 着火点から上部の火球をつなぐ軸（火柱・煙柱）を深度バッファへ合成します。
   * 初期は膨らんだ球根状で、中盤以降は渦に吸い上げられて細く千切れます。
   */
  function renderPlume(buffers, flow, t, geom, noise, params) {
    const { wind, cy, rx, ry, fy, frontW } = geom;
    const { density, heat: heatMap } = flow;
    const scale = params.scale;

    const end = sampleCurve(t, [5, 162, 11, 162, 14, 155, 16, 144, 19, 121, 22, 101, 25, 77, 28, 45]);
    const shoulder = fy + 13 * (1 - smoothstep(5, 7, t));
    const root = smoothstep(10.4, 16, t);
    const fade = smoothstep(21, 27.3, t);
    const wisps = smoothstep(14, 23, t);
    const pulse = 1 - smoothstep(6.1, 10.8, t);
    const top = cy - ry * 0.5;

    const bodyWidth = sampleCurve(t, [5, 17, 6, 21, 8, 23, 11, 25, 15, 28, 21, 24, 25, 18, 28, 6]) * scale;
    const heatBoost = params.intensity * 1.15;
    const coolingBias = -params.intensity * 0.65;
    const coreHeat = sampleCurve(t, [5, 3.4, 6, 3.5, 7.6, 5.25, 9, 3.8, 11, 1.35, 13, -0.5, 16, -4.5]) + heatBoost;
    const groundHeat = sampleCurve(t, [5, 1, 6, 2.6, 7, 4.9, 8.4, 3.3, 10, 1.4, 12, -0.65, 14, -2.8, 16, -5]) + heatBoost;

    const halfSpan = Math.min(SAFE_MAX_X, Math.ceil(36 * Math.max(1, scale) + Math.abs(wind)));
    const startY = Math.max(1, Math.floor(top));
    const endY = Math.min(FLOOR_Y + 3, end + 5, HEIGHT - 2);

    for (let y = startY; y < endY; y++) {
      const v = clamp((y - shoulder) / (end - shoulder), 0, 1.16);
      const neck = smoothstep(cy - 6, shoulder, y);
      const waist = mix(rx * 0.83, Math.max(bodyWidth, frontW * 0.86), neck);
      const cone = Math.sqrt(Math.max(0, 1 - v ** (3 + 1.7 * pulse))) * (1 - 0.19 * v);
      const draw = 1 - (1.06 + 0.13 * wisps) * v;
      const radius = waist * mix(cone, draw, root) * smoothstep(top, cy, y);
      const shift = wind * (1 - 0.6 * neck) + 2.1 * Math.sin(t * 0.49 + v * 4) * root;
      const fireBase = mix(coreHeat, groundHeat, smoothstep(0, 0.7, v));
      const split = wisps * smoothstep(0.23, 0.72, v);
      const rowOffset = y * WIDTH + HALF_WIDTH;

      for (let x = -halfSpan; x <= halfSpan; x++) {
        const idx = rowOffset + x;
        const d = density[idx];
        const f = heatMap[idx];
        const dx = x - shift + root * (2.7 * d + 2.2 * f);
        const streak = noise(dx * 0.53 + d, y * 0.129 + f * 0.68);
        const warp = (0.46 + 0.54 * smoothstep(5.5, 11, t)) * (d * 3.25 + f * 2.34)
          + (1.1 + 4.7 * root + 3.1 * split) * streak;
        const dist = radius + warp - Math.abs(dx);

        if (dist < 0 || v > 1 + 0.015 * warp * root || y <= top) continue;
        if (split > 0 && d + 0.72 * streak + dist * 0.07 < split * 1.56 - 1.48) continue;
        if (fade && d + 0.55 * f + 0.4 * streak + 0.025 * dist < -1.4 + fade * 3) continue;

        const u = clamp(dx / Math.max(2, radius + warp), -1, 1);
        const normal = Math.sqrt(1 - u * u);
        const relief = 0.95 * normal - 0.15 * u - 0.67 * smoothstep(0.63, 1, v);
        const z = -10 + (15 + 4 * neck) * normal + 3 * d - 4 * v;
        const light = relief + (0.13 + 0.23 * root) * streak - 0.18 * root;
        const heat = fireBase - smoothstep(0.67, 1, v) * 3.2 + 0.5 * streak;
        const cold = t + 0.25 + coolingBias + 2.6 * v + d;
        const curl = (0.39 + 0.61 * neck)
          * (1 - smoothstep(14, 17, t))
          * smoothstep(5.5, 9, t)
          * (1 - smoothstep(0.57, 1, v));

        buffers.deposit(idx, z, light, heat, cold, curl);
      }
    }
  }

  /**
   * 着火直後 (t < 6.6) の地面の衝撃ボウルと、空へ突き抜ける白熱火柱を描画します。
   */
  function renderIgnition(out, t, noise, params) {
    const scale = params.scale;
    const heatBoost = params.intensity * 1.3;

    const radius = sampleCurve(t, [0, 10, 3, 19, 5.2, 25, 7, 23, 8, 16]) * scale;
    const bowlH = sampleCurve(t, [0, 4, 3, 5, 4.4, 6, 5.25, 7, 6.6, 9]) * scale;
    const spike = sampleCurve(t, [0, 0, 3, 4, 4, 25, 5, 56, 6, 100, 6.6, 112]) * scale;
    const baseY = FLOOR_Y - bowlH;
    const maxSpan = Math.min(SAFE_MAX_X, Math.ceil(26 * Math.max(1, scale)));

    for (let x = -maxSpan; x <= maxSpan; x++) {
      const u = x / radius;
      if (Math.abs(u) >= 1) continue;
      const bowl = Math.sqrt(1 - u * u);
      const ridge = baseY + Math.min(5, bowlH * 0.46) * bowl;
      const jag = noise(x * 0.7, t * 0.55);
      const jet = spike * clamp(1 - u ** 4 * 8.2) * (0.92 + 0.24 * jag);
      const startY = Math.max(1, Math.floor(baseY - jet - 4));

      for (let y = startY; y <= FLOOR_Y; y++) {
        const idx = y * WIDTH + x + HALF_WIDTH;
        const v = (y - baseY) / bowlH;
        const distSq = u * u + v * v;
        if (v > 0 && distSq > 1) break;

        const stripe = jag * 0.52 + noise(x * 0.4, y * 0.09 + t) * 0.42;
        const plumeProgress = (baseY - y) / (jet + 0.1) + 0.09 * stripe;
        let colorIndex;

        if (plumeProgress < 1 && jet > 1 && y <= ridge) {
          colorIndex = toFireIndex(14.4 + heatBoost - 17 * u * u - 14 * Math.max(0, plumeProgress) ** 1.52 + stripe);
        } else if (Math.abs(y - baseY) < Math.min(bowlH, 5) * bowl) {
          colorIndex = t < 3
            ? toSootIndex(3.8 - 3 * distSq)
            : toFireIndex(1.4 + heatBoost * 0.7 - 1.6 * u * u + stripe + 5.3 * Math.max(0, v));
        } else {
          continue;
        }
        out[idx] = colorIndex;
      }
    }
  }

  /**
   * 爆発の周囲に飛び散る 3 種類の微細粒子（火花・上昇煤・終盤の霧散粒）を描画します。
   * 既存の炎や煙の上は塗りつぶさず、背景が透明なピクセルにのみ配置します。
   */
  function renderFlecks(out, particles, t, lean, params) {
    const scale = params.scale;
    const heatBoost = params.intensity * 0.9;
    const userWind = (params.wind || 0) * 6;

    const plotIfEmpty = (x, y, colorIndex) => {
      const px = Math.round(x) + HALF_WIDTH;
      const py = Math.round(y);
      if (px <= 0 || px >= WIDTH - 1 || py <= 0 || py >= HEIGHT - 1) return;
      const idx = py * WIDTH + px;
      if (!out[idx]) out[idx] = colorIndex;
    };

    for (const p of particles) {
      // 1. 初期に地面付近から飛び上がる火の粉
      if (t > 3.5 && t < 12 && p.life < 0.34) {
        const age = t - 3.5 - p.w * 2.4;
        if (age <= 0 || age > 3.8 + p.life * 6) continue;
        const y = FLOOR_Y - 12 - ((32 + p.v * 29) * age - 6.4 * age * age) * scale;
        const x = ((6 + age * 6.3) * p.u + age * p.drift) * scale + userWind * 0.12 * age;
        const colorIndex = toFireIndex(6 + heatBoost - age * 0.75 - 4 * p.life);
        plotIfEmpty(x, y, colorIndex);
        if (p.v > 0.58) plotIfEmpty(x, y + 1, colorIndex);
      }

      // 2. 中盤の柱に沿って昇る煤の粒
      if (t > 11 && t < 29 && p.v < 0.4) {
        const age = t - 11 - 13 * p.life;
        if (age < 0 || age > 4 + p.v * 3) continue;
        const y = 156 - 5.6 * (t - 11) - p.w * 57 * scale + 0.16 * age * age;
        const x = ((6 + 21 * p.w) * p.u + (p.drift + p.u) * age + 2.3 * Math.sin(age + p.w * 6)) * scale
          + userWind * 0.25 * smoothstep(11, 24, t);
        plotIfEmpty(x, y, toSootIndex(1.55 - age * 0.32 + p.drift));
      }
    }

    // 3. 終盤に上空で散りながら消える細かい煙粒
    if (t > 23 && t < 30.5) {
      for (const p of particles) {
        const age = t - 23.5 - 4.1 * p.life;
        if (age < 0 || age > 1.15 + 1.7 * p.v) continue;
        const x = lean + (29 * p.u + age * (1.3 * p.drift + 2.2 * p.u)) * scale;
        const y = 14 + p.w * 28 * scale + age * (3.5 * p.u * p.u - 2.7) - 1.6 * Math.sin(age);
        plotIfEmpty(x, y, toSootIndex(1.35 - age * 0.6 + p.drift));
      }
    }
  }

  return {
    createLayerBuffers,
    buildCloudBank,
    buildParticles,
    renderIgnition,
    renderPlume,
    renderCloudBank,
    shadeCloudBuffers,
    renderFlecks,
  };
});
