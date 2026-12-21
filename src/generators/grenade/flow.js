/**
 * グレネード系爆発の 2D 渦輪（vortex ring）流体移流シミュレーション。
 *
 * 爆発ガスの断面をモデル化しています。
 * 流線関数 ψ ∝ x * exp(-u² - v²) の回転から得られる速度場により、
 * 中心軸を上昇したガスが上端で左右に分かれ、外側から下向きに巻き戻る動きを作ります。
 * 前フレームの煙密度 (density) と熱 (heat) をセミ・ラグランジュ法（双3次補間）で
 * 引き継ぎながら、短い時間窓のノイズを連続的に補給することで、
 * 引き伸ばされすぎない自然な巻き上がり模様を生成します。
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
    root.PixelBlast.grenadeFlow = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, (math, config) => {
  'use strict';

  const { clamp, mix, smoothstep, sampleField2D } = math;
  const { WIDTH, HEIGHT, getHeadY, getFrontY } = config;

  /** 流体場を更新する X 範囲（中心 0 基準、キャンバス端から余裕を持たせる） */
  const FLOW_HALF_X = 48;
  const TRACE_CLAMP_X = 46;
  const NOISE_CYCLE_DURATION = 2.6;

  /**
   * 1 ステップ分の流体移流を計算します。
   *
   * @param {{ density: Float32Array, heat: Float32Array } | undefined} previousFlow - 前フレームの流体場
   * @param {number} t - 現在のシミュレーション時刻
   * @param {number} dt - 前フレームからの時間差
   * @param {function(number, number): number} noise - 2D バリューノイズ関数
   * @param {{ lean: number, roll: number, turbulence?: number }} state - シード由来の個性と乱流倍率
   */
  function advectFlow(previousFlow, t, dt, noise, { lean, roll, turbulence = 1 }) {
    const density = new Float32Array(WIDTH * HEIGHT);
    const heat = new Float32Array(WIDTH * HEIGHT);

    // 爆発の進行段階（age: 膨張期, late: 霧散期, source: 地面からの噴出終了度）
    const age = smoothstep(6, 14, t);
    const late = smoothstep(20, 29, t);
    const sourceDone = smoothstep(10, 16, t);

    // 渦輪の中心Y（上段 crown と手前 surge の中間に配置）
    const headY = getHeadY(t);
    const frontY = getFrontY(t);
    const vortexCenterY = headY + (frontY - headY) * 0.31;

    // 渦輪の形状と強さ
    const windOffset = lean * smoothstep(6, 24, t);
    const jetWidth = 20.5 + 1.7 * Math.sin(t * 0.49) + 1.8 * late;
    const jetHeight = 25 - 7 * late - 4 * smoothstep(17, 23, t);
    const vortexScale = 0.75 + 0.25 * turbulence; // turbulence=1 のとき 1.0
    const vortexStrength = (4.3 + 5.6 * age) * (1 - 0.49 * late) * vortexScale;
    const buoyancy = 2.2 + 1.15 * (1 - age);
    const noiseVelocityGain = 2.7 * turbulence;

    // 時間で揺らぐ軸の傾き・左右非対称性
    const phase = 0.41 * t;
    const sway = 3.8 * Math.sin(phase + 7 * roll);
    const tilt = 0.13 * Math.cos(phase * 1.3 + lean) + 0.2 * roll;
    const sideBias = 0.3 * Math.sin(phase * 1.62 + 9 * roll);
    const verticalSkew = (5 * Math.sin(phase + lean) + roll * 10) / jetHeight;

    // オーバーラップ時間窓（フローノイズ）：
    // 2 つの位相ずらしノイズを滑らかにクロスフェードすることで、
    // ガスと一緒に移動しつつ線状に引き伸ばされない細部を補給する
    const cyclePos = t / NOISE_CYCLE_DURATION;
    const cycleIndex = Math.floor(cyclePos);
    const cycleBlend = smoothstep(0, 1, cyclePos - cycleIndex);
    const cycleTravel = (cyclePos - cycleIndex) * NOISE_CYCLE_DURATION;
    const varianceNorm = 1 / Math.hypot(1 - cycleBlend, cycleBlend);

    const halfWidth = WIDTH / 2;

    for (let y = 1; y < HEIGHT - 1; y++) {
      const dy = y - vortexCenterY;
      const normY = dy / jetHeight;
      const plumeAxisX = windOffset + sway + tilt * clamp(dy, -24, 35) + 1.6 * Math.sin(y * 0.12 - phase);
      const liftMask = smoothstep(162, 111, y) * (1 - sourceDone) + sourceDone;
      const upwardRise = buoyancy + clamp(dy * 0.06, -0.35, 4.25);
      const feeding = smoothstep(0, 40, dy) * (1 - 0.63 * sourceDone);
      const ignitionFlare = (1 - sourceDone) * smoothstep(123, 153, y);

      const rowOffset = y * WIDTH + halfWidth;

      for (let x = -FLOW_HALF_X; x <= FLOW_HALF_X; x++) {
        const idx = rowOffset + x;
        const u = (x - plumeAxisX) / jetWidth;
        const side = clamp(u, -1, 1);
        const v = normY + verticalSkew * side;

        // 渦輪の流線関数から解析的に速度ベクトル (vx, vy) を計算
        const vortex = vortexStrength * (1 + side * sideBias) * Math.exp(-u * u - v * v);
        const turbX = noise(x * 0.086 + phase, y * 0.078);
        const turbY = noise(x * 0.075 + 70, y * 0.09 - phase);
        const coreJet = Math.exp(-u * u * 1.4);

        const vx = -2 * vortex * u * v * jetWidth / jetHeight
          + noiseVelocityGain * turbX
          + ignitionFlare * u * 1.65
          - feeding * u * 0.9;

        const vy = -(1 - 2 * u * u) * vortex
          - upwardRise * liftMask
          - feeding * liftMask * (3.8 * coreJet - 1.9)
          + noiseVelocityGain * turbY;

        // 流れに沿って移動する 2 つの時間窓から新鮮な煙・熱ディテールを抽出
        const sampleX = x + 1.4 * turbX;
        const sampleY = y + 1.6 * turbY;
        const ax = sampleX - cycleTravel * vx;
        const ay = sampleY - cycleTravel * vy + cycleIndex * 150;
        const bx = ax + NOISE_CYCLE_DURATION * vx;
        const by = ay + NOISE_CYCLE_DURATION * vy + 150;

        const smokeSource = varianceNorm * mix(
          noise(ax * 0.104, ay * 0.09),
          noise(bx * 0.104, by * 0.09),
          cycleBlend
        );
        const heatSource = varianceNorm * mix(
          noise(ax * 0.215, ay * 0.17),
          noise(bx * 0.215, by * 0.17),
          cycleBlend
        );

        if (!previousFlow) {
          density[idx] = smokeSource;
          heat[idx] = heatSource;
          continue;
        }

        // セミ・ラグランジュ移流：現在ピクセルから速度の逆向きに dt だけ遡り、
        // 前フレームの値を双 3 次補間で読み取って新規ソースと合成する
        const prevX = clamp(x - dt * vx, -TRACE_CLAMP_X, TRACE_CLAMP_X) + halfWidth;
        const prevY = clamp(y - dt * vy, 2, HEIGHT - 3);
        const baseIdx = (prevY | 0) * WIDTH + (prevX | 0);
        const fx = prevX % 1;
        const fy = prevY % 1;

        const oldDensity = sampleField2D(previousFlow.density, WIDTH, baseIdx, fx, fy);
        const oldHeat = sampleField2D(previousFlow.heat, WIDTH, baseIdx, fx, fy);

        // 着火点付近 (ignitionFlare が高い場所) では細かいソースの補給比率を高める
        density[idx] = clamp(
          (0.808 - 0.06 * ignitionFlare) * oldDensity + (0.264 + 0.06 * ignitionFlare) * smokeSource,
          -1,
          1
        );
        heat[idx] = clamp(
          (0.73 - 0.1 * ignitionFlare) * oldHeat + (0.375 + 0.09 * ignitionFlare) * heatSource,
          -1,
          1
        );
      }
    }

    return { density, heat };
  }

  return {
    advectFlow,
  };
});
