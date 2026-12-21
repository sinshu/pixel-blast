/* Indexed, orthographic sprite renderer. One pixel here is one pixel of art. */
const Explosion = (() => {
  'use strict';

  const width = 128, height = 176, floor = 162;
  const palette = [
    null,
    '#281808', '#382810', '#483820', '#685840', '#807058', '#a09078',
    '#600000', '#902800', '#b84808', '#d06020', '#e88830',
    '#f8b040', '#f8d828', '#f8f880', '#f8f8f8',
  ];

  // Emphasize the roll at the top of the blast. Keep the initial strike fast.
  const poses = [
    0, 2, 3.5, 4.4, 5.25, 6, 6.6, 7.2, 7.75, 8.25, 8.7, 9.15,
    9.6, 10, 10.4, 10.8, 11.2, 11.6, 12, 12.4, 12.8, 13.2, 13.65, 14.1,
    14.55, 15, 15.5, 16, 16.5, 17, 17.5, 18, 18.6, 19.2, 19.8, 20.4,
    21, 21.6, 22.2, 22.8, 23.4, 24, 24.6, 25.2, 25.8, 26.4, 27, 27.8,
    28.6, 29.5, 30.5, 31,
  ];
  const clamp = (a, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, a));
  const mix = (a, b, t) => a + (b - a) * t;
  function smooth(a, b, t) {
    const v = clamp((t - a) / (b - a));
    return v * v * (3 - 2 * v);
  }
  function curve(t, keys) {
    for (let i = 2; i < keys.length; i += 2) {
      if (t < keys[i]) {
        return mix(keys[i - 1], keys[i + 1], clamp((t - keys[i - 2]) / (keys[i] - keys[i - 2])));
      }
    }
    return keys[keys.length - 1];
  }
  const fire = value => 7 + clamp(Math.round(value), 0, 8);
  const soot = value => 1 + clamp(Math.round(value), 0, 5);

  // Cubic interpolation keeps narrow folds intact after many advection steps.
  function cubic(a, b, c, d, f) {
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d
      + f * (3 * (b - c) + d - a)));
  }
  function row(field, i, f) {
    return cubic(field[i - 1], field[i], field[i + 1], field[i + 2], f);
  }
  function sample(field, i, fx, fy) {
    return cubic(row(field, i - width, fx), row(field, i, fx),
      row(field, i + width, fx), row(field, i + 2 * width, fx), fy);
  }

  const headY = t => curve(t, [5.25, 119, 6, 94, 6.6, 78, 7.2, 70, 8, 64, 9, 58, 11, 51,
    13, 47, 16, 42, 20, 35, 23, 30, 26, 26, 30, 21]);
  const frontY = t => curve(t, [5, 137, 6, 119, 7, 104, 7.7, 105, 9, 102, 11, 93, 14, 77,
    16, 67, 18, 60, 20, 54, 23, 43, 26, 32, 30, 22]);

  // A cross-section of the vortex ring. Its stream function is proportional
  // to x exp(-x²/w² - y²/h²), so the jet splits at the top and returns
  // along both flanks. The whole pair rises as the plume loses momentum.
  function advect(previous, t, dt, noise, lean, roll) {
    const density = new Float32Array(width * height);
    const heat = new Float32Array(width * height);
    const age = smooth(6, 14, t);
    const late = smooth(20, 29, t);
    const center = headY(t) + (frontY(t) - headY(t)) * 0.31;
    const wind = lean * smooth(6, 24, t);
    const jetWidth = 20.5 + 1.7 * Math.sin(t * 0.49) + 1.8 * late;
    const jetHeight = 25 - 7 * late - 4 * smooth(17, 23, t);
    const strength = (4.3 + 5.6 * age) * (1 - 0.49 * late);
    const buoyancy = 2.2 + 1.15 * (1 - age);
    const source = smooth(10, 16, t);
    const phase = 0.41 * t;
    const sway = 3.8 * Math.sin(phase + 7 * roll);
    const tilt = 0.13 * Math.cos(phase * 1.3 + lean) + 0.2 * roll;
    const bias = 0.3 * Math.sin(phase * 1.62 + 9 * roll);
    const skew = (5 * Math.sin(phase + lean) + roll * 10) / jetHeight;
    // Inject fresh wisps in short, overlapping time windows. Each source
    // travels with the gas, then fades out before it can stretch into lines.
    const time = t / 2.6;
    const cycle = Math.floor(time);
    const blend = smooth(0, 1, time - cycle);
    const travel = (time - cycle) * 2.6;
    const weight = 1 / Math.hypot(1 - blend, blend);

    for (let y = 1; y < height - 1; y++) {
      const dy = y - center;
      const h = dy / jetHeight;
      const axis = wind + sway + tilt * clamp(dy, -24, 35) + 1.6 * Math.sin(y * 0.12 - phase);
      const lift = smooth(162, 111, y) * (1 - source) + source;
      const rise = buoyancy + clamp(dy * 0.06, -0.35, 4.25);
      const feeding = smooth(0, 40, dy) * (1 - 0.63 * source);
      const flare = (1 - source) * smooth(123, 153, y);
      for (let x = -48; x <= 48; x++) {
        const i = y * width + x + width / 2;
        const u = (x - axis) / jetWidth;
        const side = clamp(u, -1, 1);
        const v = h + skew * side;
        const vortex = strength * (1 + side * bias) * Math.exp(-u * u - v * v);
        const n = noise(x * 0.086 + phase, y * 0.078);
        const m = noise(x * 0.075 + 70, y * 0.09 - phase);
        const jet = Math.exp(-u * u * 1.4);
        const vx = -2 * vortex * u * v * jetWidth / jetHeight
          + 2.7 * n + flare * u * 1.65 - feeding * u * 0.9;
        const vy = -(1 - 2 * u * u) * vortex - rise * lift
          - feeding * lift * (3.8 * jet - 1.9) + 2.7 * m;
        const a = x + 1.4 * n, b = y + 1.6 * m;
        const ax = a - travel * vx, ay = b - travel * vy + cycle * 150;
        const bx = ax + 2.6 * vx, by = ay + 2.6 * vy + 150;
        const smokeSource = weight * mix(noise(ax * 0.104, ay * 0.09), noise(bx * 0.104, by * 0.09), blend);
        const heatSource = weight * mix(noise(ax * 0.215, ay * 0.17), noise(bx * 0.215, by * 0.17), blend);
        if (!previous) {
          density[i] = smokeSource;
          heat[i] = heatSource;
          continue;
        }
        // Trace each pixel back into the previous frame. Gradually replenish
        // small-scale detail, especially near the stationary ignition point.
        const xx = clamp(x - dt * vx, -46, 46) + width / 2;
        const yy = clamp(y - dt * vy, 2, height - 3);
        const j = (yy | 0) * width + (xx | 0);
        const fx = xx % 1, fy = yy % 1;
        const oldDensity = sample(previous.density, j, fx, fy);
        const oldHeat = sample(previous.heat, j, fx, fy);
        density[i] = clamp((0.808 - 0.06 * flare) * oldDensity + (0.264 + 0.06 * flare) * smokeSource, -1, 1);
        heat[i] = clamp((0.73 - 0.1 * flare) * oldHeat + (0.375 + 0.09 * flare) * heatSource, -1, 1);
      }
    }
    return {density, heat};
  }

  function randomSource(seed) {
    let state = seed | 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) | 0;
      return (state >>> 0) / 4294967296;
    };
  }

  function noiseSource(random) {
    const grid = Float32Array.from({length: 65536}, () => 2 * random() - 1);
    return function noise(x, y) {
      const i = Math.floor(x), j = Math.floor(y);
      const u = x - i, v = y - j;
      const a = (i & 255) + ((j & 255) << 8);
      const b = ((i + 1) & 255) + ((j & 255) << 8);
      const k = u * u * (3 - 2 * u);
      return mix(mix(grid[a], grid[b], k),
        mix(grid[(a + 256) & 65535], grid[(b + 256) & 65535], k), v * v * (3 - 2 * v));
    };
  }

  // Positions and radii in the rolling cloud's local space. The front bank
  // rises through the underside of the crown and overtakes it as it cools.
  // Each row is center x/y, radius x/y, depth, and residual heat.
  const crown = [
    [0, 1, 29, 26, -16, 0],
    [-18, -6, 13, 14, -5, 0], [17, -5, 14, 15, -5, 0],
    [-5, -14, 15, 14, -3, 0], [10, -13, 13, 12, -6, 0],
    [-18, 10, 12, 12, -3, 0], [17, 10, 13, 12, -3, 0],
    [0, 17, 16, 14, -3, 0],
    [-9, -4, 13, 13, 2, 0.4], [11, -6, 13, 11, 2, 0.6],
    [-12, 9, 12, 11, 4, 0], [10, 9, 13, 12, 5, 0.6],
    [0, 1, 11, 10, 8, 0.6],
  ];
  const surge = [
    [0, 1, 26, 26, -15, 0],
    [-16, 2, 12, 15, -2, 0], [16, 2, 12, 16, -2, 0],
    [3, 15, 15, 14, -2, 0],
    [-12, -10, 11, 14, 0, 0.5], [12, -10, 12, 13, 0, 0.8],
    [-1, -13, 15, 15, 3, 1],
    [-12, 8, 10, 13, 5, 0], [12, 7, 11, 14, 5, 0.4],
    [-3, -4, 14, 14, 6, 0.6],
    [-3, 14, 11, 12, 6, 0.4], [12, 12, 10, 10, 3, -0.2],
  ];

  function create(seed) {
    const random = randomSource(seed);
    const noise = noiseSource(random);
    const signed = () => 2 * random() - 1;
    const lean = signed() * 4;
    const mirror = signed() < 0 ? 1 : -1;
    const roll = signed() * 0.45;
    const count = width * height;
    const depth = new Float32Array(count);
    const tone = new Float32Array(count);
    const temperature = new Float32Array(count);
    const cooling = new Float32Array(count);
    const curls = new Float32Array(count);
    const radiance = new Float32Array(count);
    const flow = [];
    let density, heatMap;

    // Cache only the transported quantities, so seeking in either direction
    // always gives the same flow as playing forward from the ignition.
    function prepareFlow(number) {
      for (let n = Math.max(4, flow.length); n <= number; n++) {
        flow[n] = advect(flow[n - 1], poses[n], poses[n] - poses[n - 1], noise, lean, roll);
      }
      density = flow[number].density;
      heatMap = flow[number].heat;
    }

    // Merge material properties before lighting and palette quantization.
    // Two overlapping fronts exchange heat, shade and relief over a depth
    // range instead of cutting one silhouette out of the other.
    function deposit(i, z, light, heat, cold, curl, feather = 0) {
      const before = depth[i];
      const blend = clamp(0.5 + (z - before) / 24);
      const w = blend * (before < -90 ? 1 : 1 - feather);
      if (w === 0) return;
      depth[i] = mix(before, z, w) + 12 * w * (1 - blend);
      tone[i] = mix(tone[i], light, w);
      temperature[i] = mix(temperature[i], heat, w);
      cooling[i] = mix(cooling[i], cold, w);
      curls[i] = mix(curls[i], curl, w);
    }

    function buildCloud(layout) {
      return layout.map(([x, y, rx, ry, z, heat], index) => {
        const scale = 1 + 0.095 * signed();
        const phase = random() * 6.28;
        const children = [];
        if (index) {
          for (let i = 0; i < 3; i++) {
            const angle = phase + i * 2.09 + signed() * 0.44;
            children.push({
              x: Math.cos(angle), y: Math.sin(angle), r: 0.42 + random() * 0.27,
              phase: random() * 6.28, birth: 13 + signed() * 3,
            });
          }
        }
        return {
          x: x + signed() * 2.2, y: y + signed() * 2.2,
          rx: rx * scale, ry: ry * scale, z: z + signed() * 1.2,
          heat: heat + signed() * 0.5, phase, children,
        };
      });
    }
    const banks = [buildCloud(crown), buildCloud(surge)];
    const particles = Array.from({length: 360}, () => ({
      u: signed(), v: random(), w: random(), drift: signed(), life: random(),
    }));

    function lobesAt(t, bank, dome) {
      const puffs = [];
      const expansion = smooth(6, 14, t);
      const smoke = smooth(15, 21, t);
      const separate = smooth(21, 29, t);
      // Lift the inner folds first. As they reach the crown they turn
      // outwards, with different radii and speeds on either side.
      const elapsed = Math.max(0, t - 10.5) * smooth(10.5, 15.5, t);
      for (const p of banks[bank]) {
        const phase = p.phase + t * 0.42;
        const side = p.x < 0 ? -1 : 1;
        const angle = side * (0.243 + 0.047 * Math.cos(p.phase) + 0.12 * roll * side) * elapsed;
        const dx = p.x - side * 13, dy = (p.y + (bank ? 4 : -3)) * 0.76;
        const swing = p.z < -11 ? 0 : 0.76 - 0.47 * smooth(9, 20, Math.hypot(dx, dy));
        const orbitX = (dx * (Math.cos(angle) - 1) - dy * Math.sin(angle)) * swing;
        const orbitY = (dy * (Math.cos(angle) - 1) + dx * Math.sin(angle)) * swing;
        const x = p.x * (0.88 + 0.12 * expansion + 0.13 * separate) + 2.16 * Math.cos(phase) + orbitX;
        // Keep the middle buoyant as the outer rolls drift down the sides.
        const y = (p.y + 1.26 * orbitY) * (1 - separate * 0.19) + 2.04 * Math.sin(phase)
          + (bank ? -1 : 1) * (expansion - 0.5) * 3
          + dome * (6.2 * clamp(x * x / 480) - 1.25);
        const z = p.z + 3 * Math.sin(phase - 1);
        const r = 1.04 + 0.102 * Math.cos(phase) - separate * (0.4 + 0.17 * Math.sin(phase));
        const rx = p.rx * r, ry = p.ry * r * (1 + separate * 0.52);
        const rz = (rx + ry) * 0.46;
        puffs.push({x, y, z, ix: 1 / rx, iy: 1 / ry, rz, heat: p.heat, small: false});
        for (const c of p.children) {
          const swell = smooth(c.birth - 3, c.birth + 5, t);
          const angle = c.phase + t * 0.54;
          const orbit = 0.41 + 0.14 * Math.sin(angle) + 0.09 * smoke;
          const r = c.r * (0.83 + 0.17 * swell);
          puffs.push({
            x: x + rx * (c.x * orbit + Math.sin(angle) * 0.13),
            y: y + ry * (c.y * orbit + Math.cos(angle) * 0.13),
            z: z + rz * (0.17 + 0.38 * swell + 0.12 * Math.sin(angle)),
            ix: 1 / (rx * r), iy: 1 / (ry * r), rz: rz * r,
            heat: p.heat, small: true,
          });
        }
      }
      return puffs;
    }

    function cloud(t, bank, cx, cy, rx, ry, offset, heat) {
      const dome = smooth(20.5, 26, t);
      const puffs = lobesAt(t, bank, dome);
      const smoke = smooth(12.5, 19, t);
      const softness = 0.7 + 1.8 * smoke;
      const length = bank ? 28 : 31;
      const sx = length / rx, sy = 28 / ry;
      const spin = bank
        ? curve(t, [5, -0.75, 9, 0.35, 13, 1.6, 15, 1.85, 18, 0.26, 23, -0.25])
        : -1.05 * Math.sin((t - 6) * 0.26);
      const forming = 1 - smooth(5.7, 10.7, t);
      const fade = smooth(21, 30, t);
      const top = Math.max(1, Math.floor(cy - ry * 1.48 - 2 * dome));
      const bottom = Math.min(floor, Math.ceil(cy + ry * 1.48));
      const radius = Math.ceil(rx * 1.44 + Math.abs(cx));
      const twistX = 4 * Math.sin(t * 0.36) + roll * 12;
      const twistY = bank ? 4 - (t - 10) * 1.4 : 11;
      const turbulence = (1 + 0.6 * fade) * (bank ? 1.25 : 1.06);
      const eddyStrength = (bank ? 2.35 : 1.55) * (1 - 0.71 * smoke);
      const leftSpin = eddyStrength * (0.74 + 0.38 * Math.sin(t * 0.74 - 1));
      const rightSpin = -eddyStrength * (0.74 + 0.38 * Math.sin(t * 0.74 + 1));
      const leftY = 9 - 4 * Math.sin(t * 0.5 - 1), rightY = 9 - 4 * Math.sin(t * 0.5 + 1);

      for (let y = top; y <= bottom; y++) {
        const rowY = (y - cy) * sy;
        const under = smooth(-10, 22, rowY);
        const seam = Math.max(0.81 * smooth(1, 26, rowY), bank ? 0.52 * smooth(-7, -27, rowY) : 0);
        const curl = (bank ? smooth(-10, 24, rowY) : smooth(4, 26, rowY) * 0.8)
          * (1 - smooth(14, 18, t));
        // The flanks turn down as the last smoke spreads. Leave headroom
        // for tall rolls to disperse without hitting the top of the sprite.
        const arc = dome * (1 - smooth(0, 29, rowY)) * sy;
        const lift = 0.3 - 8 * smooth(5.8, 0, y);
        for (let x = -radius; x <= radius; x++) {
          const u = (x - cx) * mirror * sx;
          const swell = arc ? 1.55 * Math.cos(0.26 * u + t * 0.39 + 7 * roll) : 0;
          const v = rowY + arc * (lift + swell - 4.3 * smooth(0, 26, Math.abs(u)));
          if (u * u + v * v > 1680) continue;
          const i = y * width + x + width / 2;
          // A broad vortex for the main curl, smaller eddies for the folds.
          const mass = density[i], fuel = heatMap[i];
          const du = u - twistX + (1.2 + 1.55 * smoke) * mass;
          const dv = v - twistY + (1.1 + 1.45 * smoke) * fuel;
          const weight = Math.max(0, 1 - (du * du + dv * dv) / (bank ? 780 : 620));
          const angle = spin * weight * weight + roll * 0.36;
          const ca = Math.cos(angle), sa = Math.sin(angle);
          let a = twistX + du * ca - dv * sa;
          let b = twistY + dv * ca + du * sa;
          const qx = a < 0 ? a + 15 : a - 15, qy = b - (a < 0 ? leftY : rightY);
          const eddy = Math.max(0, 1 - (qx * qx + qy * qy) / 260);
          const phi = eddy * eddy * (a < 0 ? leftSpin : rightSpin);
          a += qx * (Math.cos(phi) - 1) - qy * Math.sin(phi);
          b += qy * (Math.cos(phi) - 1) + qx * Math.sin(phi);
          const nx = a + 2.6 * fuel + 1.45 * Math.sin(t * 0.56);
          const ny = b + 2.65 * mass + 1.5 * Math.cos(t * 0.56);
          const large = noise(nx * 0.112, ny * 0.112);
          const fine = noise(nx * 0.43, ny * 0.43);
          const grain = noise(nx * 0.83, ny * 0.83);
          const px = a + turbulence * (large * 1.95 + fine * 0.72 + grain * 0.31);
          const py = b + turbulence * (noise(nx * 0.13, ny * 0.13 + 60) * 1.94
            + noise(nx * 0.39 + 42, ny * 0.39) * 0.82 + grain * 0.22);
          let best = -100, lum = 0, temp = 0, cover = 0;
          for (let k = 0; k < puffs.length; k++) {
            const p = puffs[k];
            const dx = (px - p.x) * p.ix;
            if (dx < -1 || dx > 1) continue;
            const dy = (py - p.y) * p.iy;
            const d = 1 - dx * dx - dy * dy;
            if (d <= 0) continue;
            const nz = Math.sqrt(d);
            const z = p.z + nz * p.rz - 8 * (1 - nz) ** 4;
            const blend = clamp(0.5 + (z - best) / (2 * softness));
            if (!blend) continue;
            best = mix(best, z, blend) + softness * blend * (1 - blend);
            const normal = nz * 0.87 - dy * 0.39 - dx * mirror * 0.25;
            lum = mix(lum, normal - (p.small ? 0.04 : 0), blend);
            temp = mix(temp, p.heat, blend);
            cover = mix(cover, nz, blend);
          }
          if (best === -100) continue;
          const z = offset + best + 0.85 * large + 0.32 * fine - 6 * (1 - cover) ** 2;
          const ripple = noise(px * 0.22 + 31, py * 0.22 + t * 0.19);
          const shade = 0.09 * large + 0.123 * ripple + 0.085 * fine + 0.047 * grain;
          const light = lum + shade - v * 0.003;
          const warmth = heat + temp + 0.58 * ripple - under * (bank ? 1.53 : 1.26)
            + (bank ? 0.66 * weight : 0);
          const cold = t + 0.65 - (bank ? 0.6 : 0) + 0.55 * large + 0.3 * fine
            - temp + (bank ? 0.078 * v : -0.042 * v) - (bank ? 1.24 * weight : 0);
          // While the column is erupting, let the connected jet show through
          // the shallow edges before the rolling fronts acquire their relief.
          const feather = forming * Math.max(seam, 0.84 * smooth(0.79, 0.19, cover));
          deposit(i, z, light, warmth, cold, curl, feather);
        }
      }
    }

    // Group the fine filaments into wider strokes only in the lower fire.
    // Combine light before mapping it to the palette, preserving the outline.
    function groupFlames(out, t, front) {
      const strength = 0.61 * smooth(7.7, 10.2, t) * (1 - smooth(13.2, 16.5, t));
      if (!strength) return;
      for (let y = Math.floor(front - 24); y <= floor + 2; y++) {
        const amount = strength * smooth(front - 24, front + 17, y);
        for (let x = 2; x < width - 2; x++) {
          const i = y * width + x;
          if (out[i] < 7) continue;
          let sum = 0, weight = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const j = i + dy * width + dx;
              const w = 5 - dx * dx - dy * dy;
              if (w <= 0 || out[j] < 7) continue;
              sum += radiance[j] * w;
              weight += w;
            }
          }
          out[i] = fire(mix(radiance[i], sum / weight, amount));
        }
      }
    }

    function shadeClouds(out, t) {
      const decay = smooth(22.9, 30, t);
      const overbright = curve(t, [7, 0, 9.5, 0.58, 12, 0.86, 15, 1.2, 17, 0.35, 19, 0]);
      const embers = smooth(16.2, 20.5, t);
      const gas = smooth(12.4, 18.4, t);
      const cy = headY(t);
      const front = frontY(t);
      const draft = smooth(5.6, 8.4, t) * (1 - smooth(13, 16.6, t));
      const relief = 0.58 + 0.42 * smooth(5.7, 10.7, t);
      const phase = 0.8 * t;
      const wind = lean * smooth(6, 24, t);
      for (let i = width * 2; i < count - width * 2; i++) {
        const z = depth[i];
        if (z < -90) continue;
        const y = (i / width) | 0, x = (i % width) - width / 2;
        const l = depth[i - 1], r = depth[i + 1];
        const up = depth[i - width], down = depth[i + width];
        const edge = Math.min(l, r, up, down) < -90;
        const occlusion = clamp((Math.max(l, r, up, down) - z - 1.1) * 0.24);
        const rim = clamp((z - Math.min(l, r, up, down) - 2) * 0.14);
        let ink = edge ? 0.57 : (0.3 * rim + 0.58 * occlusion) * (1 - 0.4 * gas) * relief;
        // A hot jet already behind the cap is an interior fold, even at
        // the first row of the new volume. Keep its light along the join.
        const jet = out[i] - 7;
        const overlap = jet >= 0 ? 1 - smooth(cy - 2, cy + 12, y) : 0;
        if (overlap) ink *= 1 - overlap * smooth(0, 5, jet);
        const d = density[i], fuel = heatMap[i];
        // Shade the folds carried by the current. Once cool, they provide
        // most of the relief and the original lobes only guide the outline.
        const dx = density[i + 2] - density[i - 2];
        const dy = density[i + 2 * width] - density[i - 2 * width];
        const fold = 0.4 * dx + 0.64 * dy;
        const body = 0.59 - 0.004 * (y - cy) - 0.00029 * x * x;
        const wrinkle = noise(x * 0.31 + 1.7 * d, y * 0.26 + 1.7 * fuel);
        const vapor = body + 0.52 * d + 0.29 * fuel + 1.14 * fold + 0.125 * wrinkle;
        const s = mix(tone[i], vapor, 0.07 + 0.46 * gas) - ink;
        const cold = cooling[i] + 1.7 * embers - 1.47 * fuel + 0.65 * d;
        const sootLevel = smooth(14.7, 19.7, cold);
        let smoke = -0.07 + 5.25 * s - 2.08 * (1 - sootLevel) - 3.25 * decay;
        smoke -= 1.13 * smooth(front + 2, front + 31, y);
        let glow = temperature[i] + 5.45 * s - overbright - 1.65 * embers;
        const filament = Math.abs(fuel + 0.28 * d + 0.37 * fold + 0.35 * wrinkle);
        glow += (0.62 + 0.55 * gas) * d + 1.06 * fuel;
        glow += curls[i] * (2.5 - 7.9 * filament + 1.8 * fold + wrinkle);
        if (overlap) glow = mix(glow, Math.max(glow, jet), overlap);
        // The hot inner filaments continue through the dark underside of
        // the advancing front. Their branches follow the same moving folds.
        if (draft > 0 && y > cy && !edge) {
          const u = x - wind + 3.7 * d + 4.6 * fuel;
          const v = y - front - 3.5 * fold;
          const strength = draft * smooth(-14, 14, v) * (1 - smooth(37, 56, v));
          const warp = noise(u * 0.13 + phase, v * 0.12 + fuel);
          const vein = noise(u * 0.19 + 0.7 * warp, v * 0.069 + 0.78 * d);
          const flare = 7.05 - 10 * Math.abs(vein + 0.17 * wrinkle) + 0.95 * warp
            - Math.abs(u) * 0.1 - 0.32 * smooth(9, 15, t) * (t - 8);
          glow = mix(glow, Math.max(glow, flare), strength);
        }
        const burning = cold < 15.2 ? glow > -1.45 : cold < 17.85 && glow > (cold - 15.2) * 0.57;
        radiance[i] = clamp(glow, -1, 9);
        let color = burning ? fire(glow) : soot(smoke);
        if (t > 21) {
          // Holes open up between the rolling puffs, then eat through them.
          const erosion = 0.55 * d + 0.42 * fuel + 0.28 * noise(x * 0.33 + d, y * 0.33 + fuel)
            + 0.22 * noise(x * 0.89 + fuel, y * 0.89 + d) + 0.28 * s;
          const threshold = 2 * decay - 1.08 + (y - 24) * 0.008
            + decay * clamp((10 - z) * 0.011, -0.14, 0.16);
          if (erosion < threshold) continue;
          if (erosion < threshold + 0.15) color = 1;
        }
        out[i] = color;
      }
      groupFlames(out, t, front);
    }

    // One spine runs from the ignition point into the cap. Its radius
    // changes from an expanding bulb to a taper drawn up by the vortex.
    function plume(t, wind, cy, rx, ry, fy, fw) {
      const end = curve(t, [5, 162, 11, 162, 14, 155, 16, 144, 19, 121, 22, 101, 25, 77, 28, 45]);
      const shoulder = fy + 13 * (1 - smooth(5, 7, t));
      const root = smooth(10.4, 16, t);
      const fade = smooth(21, 27.3, t);
      const wisps = smooth(14, 23, t);
      const pulse = 1 - smooth(6.1, 10.8, t);
      // Fill the pinched waist only during the first upward rush.
      const burst = 1 - smooth(6.7, 9.15, t);
      const bridge = 2.25 * smooth(5.25, 6.7, t) * burst;
      const top = cy - ry * 0.5;
      const bodyWidth = curve(t, [5, 17, 6, 21, 8, 23, 11, 25, 15, 28, 21, 24, 25, 18, 28, 6]);
      const coreHeat = curve(t, [5, 3.4, 6, 3.5, 7.6, 5.25, 9, 3.8, 11, 1.35, 13, -0.5, 16, -4.5]);
      const groundHeat = curve(t, [5, 1, 6, 2.6, 7, 4.9, 8.4, 3.3, 10, 1.4, 12, -0.65, 14, -2.8, 16, -5]);
      for (let y = Math.floor(top); y < Math.min(floor + 3, end + 5); y++) {
        const v = clamp((y - shoulder) / (end - shoulder), 0, 1.16);
        const neck = smooth(cy - 6, shoulder, y);
        const waist = mix(rx * 0.83, Math.max(bodyWidth, fw * 0.86), neck)
          + bridge * (1 - smooth(0, 0.6, v));
        const cone = Math.sqrt(Math.max(0, 1 - v ** (3 + 1.7 * pulse))) * (1 - 0.19 * v);
        const draw = 1 - (1.06 + 0.13 * wisps) * v;
        const radius = waist * mix(cone, draw, root) * smooth(top, cy, y);
        const shift = wind * (1 - 0.6 * neck) + 2.1 * Math.sin(t * 0.49 + v * 4) * root;
        const fireBase = mix(coreHeat - 0.74 * burst, groundHeat, smooth(0, 0.7, v));
        const split = wisps * smooth(0.23, 0.72, v);
        for (let x = -36; x <= 36; x++) {
          const i = y * width + x + width / 2;
          const d = density[i], f = heatMap[i];
          const dx = x - shift + root * (2.7 * d + 2.2 * f);
          const streak = noise(dx * 0.53 + d, y * 0.129 + f * 0.68);
          const warp = (0.46 + 0.54 * smooth(5.5, 11, t)) * (d * 3.25 + f * 2.34)
            + (1.1 + 4.7 * root + 3.1 * split) * streak;
          const dist = radius + warp - Math.abs(dx);
          if (dist < 0 || v > 1 + 0.015 * warp * root || y <= top) continue;
          if (split > 0 && d + 0.72 * streak + dist * 0.07 < split * 1.56 - 1.48) continue;
          if (fade && d + 0.55 * f + 0.4 * streak + 0.025 * dist < -1.4 + fade * 3) continue;
          const u = clamp(dx / Math.max(2, radius + warp), -1, 1);
          const normal = Math.sqrt(1 - u * u);
          const relief = 0.95 * normal - 0.15 * u - 0.67 * smooth(0.63, 1, v);
          const z = -10 + (15 + 4 * neck) * normal + 3 * d - 4 * v;
          const light = relief + (0.13 + 0.23 * root) * streak - 0.18 * root;
          const heat = fireBase - smooth(0.67, 1, v) * 3.2 + 0.5 * streak;
          const cold = t + 0.25 + 2.6 * v + d;
          deposit(i, z, light, heat, cold, (0.39 + 0.61 * neck) * (1 - smooth(14, 17, t))
            * smooth(5.5, 9, t) * (1 - smooth(0.57, 1, v)));
        }
      }
    }

    function ignition(out, t) {
      const radius = curve(t, [0, 10, 3, 19, 5.2, 25, 7, 23, 8, 16]);
      const h = curve(t, [0, 4, 3, 5, 4.4, 6, 5.25, 7, 6.6, 9]);
      const spike = curve(t, [0, 0, 3, 4, 4, 25, 5, 56, 6, 100, 6.6, 112]);
      const y0 = floor - h;
      for (let x = -26; x <= 26; x++) {
        const u = x / radius;
        if (Math.abs(u) >= 1) continue;
        const bowl = Math.sqrt(1 - u * u);
        const ridge = y0 + Math.min(5, h * 0.46) * bowl;
        const jag = noise(x * 0.7, t * 0.55);
        const jet = spike * clamp(1 - u ** 4 * 8.2) * (0.92 + 0.24 * jag);
        for (let y = Math.max(1, Math.floor(y0 - jet - 4)); y <= floor; y++) {
          const i = y * width + x + width / 2;
          const v = (y - y0) / h;
          const d = u * u + v * v;
          if (v > 0 && d > 1) break;
          const stripe = jag * 0.52 + noise(x * 0.4, y * 0.09 + t) * 0.42;
          const plume = (y0 - y) / (jet + 0.1) + 0.09 * stripe;
          let c;
          if (plume < 1 && jet > 1 && y <= ridge) {
            c = fire(14.4 - 17 * u * u - 14 * Math.max(0, plume) ** 1.52 + stripe);
          } else if (t < 3 && Math.abs(y - y0) < h * bowl) {
            c = soot(3.8 - 3 * d);
          } else continue;
          out[i] = c;
        }
      }
    }

    // The flash spreads along the ground while the foot of the jet lifts.
    // Sample in expanding coordinates so breaks in the rim travel with it.
    function groundFlash(out, t) {
      const radius = curve(t, [3.5, 20, 4.4, 23, 5.25, 27, 6.6, 35, 9.6, 48]);
      const spread = smooth(4.4, 9.35, t);
      const thickness = 5 + 1.25 * spread;
      const origin = floor - 5 - smooth(3.5, 5.25, t);
      const scatter = smooth(7.75, 9.5, t);
      const reach = Math.ceil(radius * 1.15);
      for (let x = -reach; x <= reach; x++) {
        const u = x / radius;
        const lift = noise(u * 9, 12) * (0.55 + 1.7 * spread);
        for (let y = floor - 17; y <= floor + 5; y++) {
          const i = y * width + x + width / 2;
          const v = (y - origin + lift) / thickness;
          const grain = noise(22 * u, 3.2 * v);
          const patch = noise(8 * u, 1.8 * v + 5);
          const r = Math.sqrt(u * u + v * v) + (0.03 + 0.1 * spread) * grain;
          const outer = 1 - r;
          const inner = r + 0.42 - 1.8 * spread;
          const mass = Math.min(outer, inner) + (0.04 + 0.15 * spread) * patch - 0.25 * scatter
            + spread * (0.17 * grain - 0.68 * (1 - Math.abs(u)));
          if (mass < 0) continue;
          const light = 1.1 + 6.3 * smooth(0, 0.39 - 0.25 * spread, mass) + 1.3 * patch
            + 0.7 * grain + 1.5 * v - 1.8 * spread;
          // The hot inner lip shines into the base without drawing a line across it.
          const glow = Math.max(light - 12 * spread * smooth(0.65, 0.06, Math.abs(u)), outer * 10 - spread * 13);
          out[i] = Math.max(out[i], fire(glow));
        }
      }
    }

    function flecks(out, t) {
      const put = (x, y, c) => {
        if (Math.abs(x) >= width / 2 || y < 1 || y >= height - 1) return;
        const i = Math.round(y) * width + Math.round(x) + width / 2;
        if (!out[i]) out[i] = c;
      };
      for (const p of particles) {
        if (t > 3.5 && t < 12 && p.life < 0.34) {
          const age = t - 3.5 - p.w * 2.4;
          if (age <= 0 || age > 3.8 + p.life * 6) continue;
          const y = floor - 12 - (32 + p.v * 29) * age + 6.4 * age * age;
          const x = (6 + age * 6.3) * p.u + age * p.drift;
          const color = fire(6 - age * 0.75 - 4 * p.life);
          put(x, y, color);
          if (p.v > 0.58) put(x, y + 1, color);
        }
        // Most soot stays in the column until the cloud starts breaking up.
        if (t > 11 && t < 29 && p.v < 0.4) {
          const age = t - 11 - 13 * p.life;
          if (age < 0 || age > 4 + p.v * 3) continue;
          const y = 156 - 5.6 * (t - 11) - p.w * 57 + 0.16 * age * age;
          const x = (6 + 21 * p.w) * p.u + (p.drift + p.u) * age + 2.3 * Math.sin(age + p.w * 6);
          put(x, y, soot(1.55 - age * 0.32 + p.drift));
        }
      }
      if (t > 23 && t < 30.5) {
        for (const p of particles) {
          const age = t - 23.5 - 4.1 * p.life;
          if (age < 0 || age > 1.15 + 1.7 * p.v) continue;
          const x = lean + 29 * p.u + age * (1.3 * p.drift + 2.2 * p.u);
          const y = 14 + p.w * 28 + age * (3.5 * p.u * p.u - 2.7) - 1.6 * Math.sin(age);
          put(x, y, soot(1.35 - age * 0.6 + p.drift));
        }
      }
    }

    function frame(number) {
      const t = poses[number];
      const out = new Uint8Array(count);
      depth.fill(-100);
      if (t < 6.6) ignition(out, t);
      if (t >= 5.25 && t < 30) {
        prepareFlow(number);
        const wind = lean * smooth(6, 24, t);
        const cy = headY(t);
        const rx = curve(t, [5, 6, 6, 14, 7, 20, 8, 25, 9, 30, 12, 31, 22, 32, 29, 30]);
        const ry = curve(t, [5, 9, 6, 19, 7, 28, 10, 31, 13, 27, 20, 25, 25, 19, 29, 14.5]);
        const heat = curve(t, [5, 1, 6.5, 3.6, 8.2, 4, 9.6, 2.1, 11.4, 0.9, 13, -0.35,
          14.5, -1.95, 16.5, -3.9, 19, -6]);
        const fy = frontY(t);
        const frontW = curve(t, [5, 12, 6, 19, 7, 23, 9, 26, 12, 29, 16, 30, 21, 29, 26, 25]);
        const frontH = curve(t, [5, 9, 6, 16, 7, 19, 8, 25, 10, 29, 12, 33, 15, 31, 18, 27,
          20, 25, 23, 18, 26, 9, 29, 6]);
        const frontHeat = curve(t, [5, 3, 7, 3.35, 8, 3, 9.4, 2.15, 11.7, 0.84, 13.4, -0.5,
          15, -1.95, 16.75, -3.8, 19.5, -6]);
        if (t < 28) plume(t, wind, cy, rx, ry, fy, frontW);
        if (t >= 6) {
          cloud(t, 0, wind, cy, rx, ry, 0, heat);
          cloud(t, 1, wind * 0.65, fy, frontW, frontH, 4, frontHeat);
        }
        shadeClouds(out, t);
      }
      if (t >= 3.5 && t < 9.6) groundFlash(out, t);
      flecks(out, t);
      return out;
    }
    return {frame};
  }
  return {create, width, height, palette, frames: poses.length, fps: 30};
})();

if (typeof module !== 'undefined') module.exports = Explosion;
