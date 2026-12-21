/* Huge explosion. Pixel coordinates are measured from the ground, y up. */
const Explosion = (() => {
  'use strict';

  const width = 128, height = 136, floor = 119;
  const palette = [
    null,
    '#100800', '#201808', '#382818', '#504030', '#685840', '#807058', '#a09078',
    '#380000', '#600000', '#902000', '#b84008', '#d05818', '#e87820',
    '#f89830', '#f8b840', '#f8d828', '#f8e860', '#f8f890', '#f8f8c0', '#f8f8f8',
  ];
  const clamp = (a, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, a));
  const fire = n => clamp(Math.round(n), 8, 20);
  const soot = n => clamp(Math.round(n), 1, 7);
  const index = (x, y) => (floor - y) * width + width / 2 + x;
  const mix = (a, b, t) => a + (b - a) * t;
  function smooth(a, b, t) {
    const v = clamp((t - a) / (b - a));
    return v * v * (3 - 2 * v);
  }

  // Flat pairs of frame number and value.
  function curve(t, keys) {
    for (let i = 2; i < keys.length; i += 2) {
      if (t < keys[i]) {
        return mix(keys[i - 1], keys[i + 1], clamp((t - keys[i - 2]) / (keys[i] - keys[i - 2])));
      }
    }
    return keys[keys.length - 1];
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

  // Local x, height, radii and depth. The broad back surfaces bridge
  // the gaps between the individual curls on the face of each bank.
  const crown = [
    [0, 0, 41, 27, -23],
    [-29, 9, 15, 15, -3], [-16, 16, 15, 14, 0], [1, 14, 15, 14, 1],
    [17, 14, 15, 14, -2], [30, 7, 14, 15, -3],
    [-30, -7, 14, 14, -1], [-17, -15, 15, 14, 2], [1, -16, 16, 13, 1],
    [20, -13, 14, 15, -1], [31, -6, 11, 12, 0],
    [-19, 3, 14, 14, 7], [-3, 6, 14, 14, 10], [17, 1, 15, 14, 9],
    [-4, -7, 13, 12, 8],
  ];
  const surge = [
    [0, 2, 43, 18, -21],
    [-36, 6, 12, 15, -2], [-23, 8, 12, 12, 0], [-10, 6, 12, 11, 1],
    [4, 9, 13, 12, -2], [19, 7, 12, 13, 0], [34, 6, 13, 12, -2],
    [-37, -6, 11, 11, 1], [-26, -3, 11, 11, 3], [-14, -6, 11, 11, 3],
    [0, -2, 13, 13, 6], [15, -5, 12, 12, 3], [28, -3, 11, 11, 2], [38, -6, 10, 10, 0],
  ];

  function create(seed) {
    const random = randomSource(seed);
    const signed = () => 2 * random() - 1;
    const noise = noiseSource(random);
    const wind = 3 * signed();

    function cluster(layout) {
      return layout.map(([x, y, rx, ry, z]) => {
        const size = 1 + 0.09 * signed();
        const phase = random() * 2 * Math.PI;
        const children = [];
        if (z > -15) {
          for (let j = 0; j < 4; j++) {
            children.push({
              phase: random() * 6.28, size: 0.33 + random() * 0.22,
              angle: phase + j * Math.PI / 2 + signed() * 0.47,
            });
          }
        }
        return {
          x: x + 1.6 * signed(), y: y + 1.5 * signed(), z: z + 1.3 * signed(),
          rx: rx * size, ry: ry * size, drift: signed(), speed: 0.3 + 0.11 * signed(),
          phase, children,
        };
      });
    }
    const head = cluster(crown);
    const belt = cluster(surge);
    const dust = cluster(Array.from({length: 15}, (_, j) => {
      const x = (j % 8 - (j < 8 ? 3.5 : 3)) * 11.6;
      return [x, j < 8 ? 2 : -3, 8.5, 10 + 2 * signed(), j < 8 ? 0 : 5];
    }));

    // Roll the two fronts outwards and down at the sides. Satellites
    // turn with the larger eddies instead of being regenerated each frame.
    function rolls(group, t) {
      const result = [];
      const lift = smooth(3, 13, t);
      const fade = smooth(15, 22, t);
      for (const p of group) {
        const a = p.phase + t * p.speed;
        const side = p.x < 0 ? -1 : 1;
        const turn = (t - 4) * (0.3 + 0.09 * p.drift) + p.x * 0.13;
        const orbit = group === dust ? 1.1 : 2.6;
        let x = p.x + orbit * Math.sin(a) + side * orbit * Math.cos(turn) * lift;
        if (group === dust) x += side * (2.3 * Math.sin(t * 0.6 + p.y) - 2);
        let y = p.y + orbit * Math.cos(a) - 0.78 * orbit * Math.sin(turn) * lift;
        if (group === dust) {
          y += 3.5 * p.drift + 2.7 * Math.cos(t * 0.59 + p.x * 0.24) - 3 * (x / 42) ** 2;
        } else {
          y -= 2.5 * smooth(14, 41, Math.abs(x)) * lift;
          y += Math.sin(0.17 * x + 0.32 * t) * 1.6;
          if (group === head) y -= 0.56 * Math.max(0, y - 14);
        }
        const z = p.z + 2 * Math.sin(a + 1);
        let size = 1 + 0.078 * Math.cos(a - 1) + fade * p.drift * 0.1;
        if (group === dust) {
          size += 0.16 * Math.sin(p.x * 0.46 + 0.61 * t);
          size *= 0.84 + 0.16 * smooth(6, 10, t);
        }
        if (group === belt) {
          y += 3.2 * Math.sin(0.34 * p.x + 0.55 * t) - 2;
          size += 0.105 * Math.sin(0.25 * p.x + 0.36 * t);
        }
        const rx = p.rx * size, ry = p.ry * size;
        const spin = p.phase + t * (0.4 + 0.14 * p.drift);
        result.push({x, y, rx, ry, z, spin, side});
        for (const c of p.children) {
          const angle = c.angle - side * (a * 0.76 + 0.25 * Math.sin(spin));
          const cycle = c.phase + t * 0.51;
          const distance = 0.58 + 0.1 * Math.cos(cycle);
          const r = c.size * (1 + 0.18 * Math.sin(cycle));
          result.push({
            x: x + rx * distance * Math.cos(angle), y: y + ry * distance * Math.sin(angle),
            rx: rx * r, ry: ry * r, z: z + rx * (0.45 + 0.2 * Math.sin(cycle)),
            spin: cycle, side,
          });
        }
      }
      return result;
    }

    const rows = Array.from({length: 96}, () => []);
    const middle = rows.length / 2;
    const depth = new Float32Array(width * height);
    const tone = new Float32Array(width * height);
    const flame = new Float32Array(width * height);
    const veins = new Float32Array(width * height);

    // Warp the sampling coordinates of each layer. Heat controls the
    // palette transition, loss breaks the surface into isolated pixels.
    function cloud(out, t, group, cx, cy, sx, sy, heat, loss) {
      const ground = group === dust;
      const top = group === head;
      const late = smooth(15, 21, t);
      const swell = smooth(6, 12, t);
      const warp = (ground ? 1.35 : 1.19) + 2.55 * clamp(loss);
      const offset = top ? 0 : ground ? 100 : 50;
      // Coarse bounds in the undistorted coordinate system.
      for (const row of rows) row.length = 0;
      let extent = 0;
      for (const p of rolls(group, t)) {
        extent = Math.max(extent, Math.abs(p.y) + p.ry);
        p.winding = 9.3 + 6.5 * smooth(6, 13, p.rx);
        p.rz = Math.min(p.rx, p.ry * 1.16);
        const first = Math.max(0, Math.floor(p.y - p.ry) + middle);
        const end = Math.min(rows.length, Math.ceil(p.y + p.ry) + middle);
        for (let j = first; j < end; j++) rows[j].push(p);
      }
      const yMax = Math.min(floor - 1, Math.ceil(cy + extent * sy + 9));
      const yMin = Math.max(ground ? -4 : 0, Math.floor(cy - extent * sy - 18));
      const trailStrength = (ground ? 0.29 : top ? 0.6 : 1) * late;
      const liftingDust = ground ? 0.13 * smooth(15, 17, t) : 0;
      depth.fill(-100);
      for (let x = -60; x <= 60; x++) {
        const u = (x - cx) / sx;
        if (Math.abs(u) > 58) continue;
        const arch = ground ? 0 : (top ? -0.9 : 5.8) * swell * (u / 43) ** 2;
        const roll = 1.9 * Math.sin(0.16 * u + t * 0.64) * swell;
        const a = u + 0.7 * t + offset;
        for (let y = yMin; y <= yMax; y++) {
          const v = (y - cy - arch - roll) / sy;
          const b = v - 1.35 * t;
          const coarse = noise(a * 0.14, b * 0.14);
          const fine = noise(a * 0.42 + coarse, b * 0.39);
          const grain = noise(a * 0.92, b * 0.96);
          const trail = trailStrength * smooth(1, -17, v);
          const shred = trail ? noise(u * 0.52, y * 0.091 - t * 0.42) + 0.49 * noise(u * 0.26, v * 0.135) : 0;
          const px = u + warp * (1.32 * coarse + 0.53 * fine + 0.23 * grain);
          const py = v + warp * (1.36 * noise(a * 0.13 + 14, b * 0.13)
            + 0.54 * noise(a * 0.38, b * 0.43 + 52) - 0.23 * grain)
            + trail * (16 * shred + 3);
          const row = rows[Math.floor(py) + middle];
          if (!row || !row.length) continue;
          let best = -100, light = 0, cover = 0, curl = 0;
          for (const p of row) {
            const dx = (px - p.x) / p.rx;
            if (Math.abs(dx) > 1) continue;
            const dy = (py - p.y) / p.ry;
            const d = 1 - dx * dx - dy * dy;
            if (d <= 0) continue;
            const nz = Math.sqrt(d);
            const z = p.z + p.rz * nz - 4 * (1 - nz) ** 3;
            const f = clamp(0.5 + (z - best) * 0.37);
            if (!f) continue;
            best = mix(best, z, f) + 1.35 * f * (1 - f);
            // Wind a bright ridge and a dark trough around each core.
            const r = Math.sqrt(1 - d);
            const angle = p.spin + p.winding * (1 - r) + coarse * 0.58;
            const ridge = (p.side * dx * Math.sin(angle) + dy * Math.cos(angle)) / (r + 0.04);
            const stripe = smooth(0.53, 0.98, ridge) - 0.51 * smooth(0.22, -0.73, ridge);
            curl = mix(curl, stripe, f);
            cover = mix(cover, nz, f);
            light = mix(light, nz * 0.72 + dy * 0.52 - dx * 0.39, f);
          }
          if (best < -90) continue;
          const edge = 1 - cover;
          const n = noise(px * 0.28 + 14, py * 0.28 - 0.3 * t);
          const breakup = liftingDust * smooth(10, -8, v);
          const dissolve = loss + breakup + 0.29 * coarse + 0.21 * fine + 0.37 * edge
            + (0.25 + 0.49 * clamp(loss)) * grain + 0.12 * trail - 0.012 * best;
          if (dissolve > 0.77) continue;
          if (ground) {
            if (y < -3 + 4 * (u / 48) ** 2 + 1.8 * fine) continue;
            if (t < 10 && y > 8 + 2.6 * (t - 6) + 4.3 * coarse + 2.7 * n
              + 3.3 * Math.sin(u * 0.29 + t * 0.5)) continue;
          }
          const i = index(x, y);
          const shade = light - 0.37 * edge * edge + 0.12 * coarse + 0.13 * n
            + 0.08 * fine + 0.068 * grain;
          depth[i] = best + 1.14 * curl + 1.73 * n + 0.84 * fine;
          tone[i] = 0.52 + 3.68 * shade + 0.71 * curl + 0.017 * v - 0.009 * u
            - 0.55 * late + (ground ? 0.97 + 0.05 * v + 1.44 * light + 0.6 * grain : 0);
          flame[i] = heat + 5.5 * shade + 2.7 * curl - 0.03 * u + 0.018 * v
            - 0.001 * (u * u + v * v) + 1.18 * n + 0.74 * fine + 0.38 * grain;
          veins[i] = curl + 0.32 * fine + 0.25 * n;
          // Light spilling from the stem wraps around the first two rolls.
          if (top && t < 4) {
            flame[i] += 6.5 * smooth(-7, -24, v) + 5 * smooth(24, 41, Math.abs(u));
          }
        }
      }
      shadeCloud(out, t, heat, group);
    }

    function shadeCloud(out, t, heat, group) {
      const ground = group === dust;
      const cold = smooth(8.5, 14.5, t);
      const hotRim = smooth(3, 7, t) * (1 - smooth(10, 14, t));
      const embers = smooth(9, 12, t) * (1 - smooth(12.2, 15.3, t));
      const flash = 1 - smooth(2, 7, t);
      for (let i = width; i < depth.length - width; i++) {
        const z = depth[i];
        if (z < -90) continue;
        const l = depth[i - 1], r = depth[i + 1], up = depth[i - width], down = depth[i + width];
        const shadow = clamp(0.25 * (Math.max(l, r, up, down) - z - 0.5));
        const rim = clamp(0.29 * (z - Math.min(l, r, up, down) - 1.8));
        const edge = Math.min(l, r, up, down) < -90;
        const ink = edge ? 1 : shadow;
        const ridge = clamp(0.28 * (4 * z - l - r - up - down - 3));
        const bright = Math.max(veins[i], 0.89 * rim, 0.78 * ridge);
        const smoke = tone[i] - 2.18 * ink + 1.83 * rim + 0.57 * ridge;
        // Backlight the crests, with a fine ink line immediately behind.
        const contour = smooth(0.72, 1, rim) - 0.66 * smooth(0.52, 0.9, shadow);
        const band = smooth(0.64, 0.98, bright);
        let glow = flame[i] - (4.35 - 2.9 * flash) * ink + 2.45 * rim + 0.67 * ridge
          + cold * (3.45 * band - 0.68) + hotRim * (2.45 * contour + 0.86 * band);
        // Red embers survive in thin lines around the darkening folds.
        if (embers > 0) {
          const line = 8.52 + 0.195 * flame[i] + 1.29 * veins[i] - 1.1 * ink;
          glow = mix(glow, line, band * embers);
          glow += 1.3 * embers * smooth(0.25, 0.71, bright) * (1 - band);
        }
        if (ground || heat < -4 || (t > 9 && glow + 1.23 * cold * bright < 8)) {
          out[i] = soot(smoke - (ground ? 0 : 1.6 * (1 - cold)));
        } else {
          out[i] = fire(glow);
        }
      }
    }

    function flash(out) {
      for (let y = 0; y < 65; y++) {
        for (let x = -44; x <= 44; x++) {
          const u = x + 2.75 * noise(x * 0.1, y * 0.09);
          const v = y + 2.9 * noise(x * 0.11, y * 0.1 + 10);
          const shell = Math.min(Math.hypot((u + 8) / 30, (v - 31) / 26),
            Math.hypot((u - 1) / 33, (v - 21) / 21), Math.hypot((u - 18) / 20, (v - 24) / 15));
          if (shell > 1) continue;
          const a = u - v * 0.69 + 1.5 * noise(u * 0.08, v * 0.1);
          const core = Math.hypot((u + 1) / 24, (v - 12) / 23);
          const streak = noise(0.3 * a, v * 0.09) + 0.72 * noise(a * 0.19, v * 0.033);
          const glow = 20.05 - 10.4 * (core - 0.9) + 3.6 * streak + u * 0.051;
          out[index(x, y)] = fire(Math.max(12, glow));
        }
      }
    }

    function bowl(out, t) {
      const rx = 13 + 6.8 * t;
      const ry = 7 + 1.55 * t;
      for (let y = 0; y < 51; y++) {
        for (let x = -42; x <= 42; x++) {
          const u = x / rx;
          const v = (y - ry) / ry;
          const ring = u * u + v * v;
          const bowl = Math.sqrt(Math.max(0, 1 - u * u));
          const flare = 0.52 * smooth(12, 34, y);
          const n = noise(x * 0.38, y * 0.14);
          if (ring > 1 && (v < 0 || Math.abs(u) > 0.87 + flare + n * 0.08)) continue;
          const lip = 1 - smooth(0, 2.8, Math.abs(y - ry + 3.2 * bowl));
          const level = Math.min(21, 27 - ring * 12 + 0.7 * n) - lip * 5.5;
          if (t === 3) {
            if (y < 8 || Math.abs(u) > 0.62 + 0.24 * n) continue;
            out[index(x, y)] = fire(21.8 - 5.1 * Math.abs(u) + 3 * n);
          } else {
            out[index(x, y)] = fire(y > ry + 1 ? 22 - 4 * Math.abs(u) + n : level);
          }
        }
      }
    }

    // The flash fans out from a narrow base, overtaking the rising crown.
    // Inverse projection along a ray keeps its tip on the same trajectory.
    const rays = Array.from({length: 76}, (_, j) => {
      const angle = (j + signed() * 0.41) / 75 * 2 - 1;
      return {
        angle, reach: random(), radius: 0.7 + 3.5 * random(),
        rate: 0.72 + 0.32 * random(), phase: random() * 6.28,
      };
    });

    function burst(out, t) {
      const spread = curve(t, [3, 24, 4, 31, 5, 34, 7, 40, 10, 40]);
      const fanHeight = curve(t, [3, 46, 4, 80, 5, 93, 6, 82, 7, 60, 8, 47, 10, 27]);
      const cooling = smooth(4, 9, t);
      for (const ray of rays) {
        const u = ray.angle;
        const side = Math.abs(u);
        const base = u * spread * 0.72;
        const tip = u * (spread + 10) + 8.9 * Math.sin(ray.phase);
        const length = fanHeight * (1 - 0.3 * side) * (0.42 + 0.62 * ray.reach)
          * (1 + 0.1 * Math.sin(ray.phase + t * ray.rate));
        for (let y = 1; y < length; y++) {
          const v = y / length;
          const cx = mix(base, tip, v);
          const r = ray.radius * (1 - v) * 1.25 + 0.33;
          for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
            const d = Math.abs(x - cx) / r;
            const n = noise(x * 0.93, y * 0.26 - t * 0.81);
            const value = 21.9 - 10 * v * v - 5.1 * d - 1.6 * side + 4.7 * n - 12.5 * cooling;
            const i = index(x, y);
            out[i] = Math.max(out[i], fire(value));
          }
        }
      }
      // Broad white foot with a single taller, narrow flame in the middle.
      const spike = curve(t, [3, 27, 4, 67, 5, 88, 6, 74, 7, 52, 8, 40, 10, 21]);
      const shift = 3 * Math.sin(t * 0.94) - 4;
      for (let y = 0; y < spike; y++) {
        for (let x = -42; x <= 42; x++) {
          const u = (x - shift * smooth(0, 40, y)) / spread;
          const v = y / spike;
          const n = noise(x * 0.72, y * 0.15 - t);
          const foot = 0.5 * Math.sqrt(Math.max(0, 1 - ((y - 10) / 10) ** 2));
          const r = 0.32 * (1 - v) + 0.64 * smooth(32, 7, y);
          const d = Math.abs(u) / Math.max(r + n * 0.23, foot, 0.01);
          if (d > 1 || y < 3.9 * u * u) continue;
          const i = index(x, y);
          out[i] = Math.max(out[i], fire(26 - 6.6 * cooling - 8 * v - 7 * d * d + n * 2.5));
        }
      }
    }

    // Longer slivers of debris cross the fire, with the coldest, sharpest
    // tips projecting past the luminous front. Each follows its own ray.
    const splinters = [
      [-20, -34, 85, 2], [-10, -15, 100, 4], [-4, -9, 106, 3],
      [4, -4, 93, 5], [5, 20, 104, 3], [14, 32, 99, 2],
      [21, 43, 87, 3], [26, 49, 57, 3], [-23, -45, 53, 2],
    ].map(([x, tip, length, radius], i) => ({
      x: x + 2 * signed(), tip: tip + 3 * signed(), radius,
      length: length + 3 * signed(), phase: random() * 6.28, core: i === 2,
    }));

    function sparks(out, t) {
      const start = curve(t, [4, 0.91, 5, 0.98, 9, 1.015, 13, 1.03]);
      const end = smooth(5, 13, t);
      const hot = 1 - smooth(5, 9, t);
      for (const p of splinters) {
        const length = p.length * start * (1 + 0.03 * Math.sin(t + p.phase));
        const tip = p.tip + (p.tip - p.x) * 0.31 * end;
        const base = p.core ? 21 : 32 + 9 * Math.cos(p.phase);
        const low = mix(base, length, end);
        for (let y = Math.ceil(low); y < length; y++) {
          const v = (y - base) / (length - base);
          const cx = mix(p.x, tip, v);
          const w = p.radius * (1 - v) * (p.core ? 3.32 : 1.3) * (0.4 + 0.6 * hot) + 0.4;
          const cutoff = smooth(0.36, 0.94, v);
          for (let x = Math.ceil(cx - w); x < cx + w; x++) {
            if (Math.abs(x) >= width / 2 - 1) continue;
            const d = Math.abs(x - cx) / w;
            const n = noise(x * 0.84, y * 0.17 + t * 0.71);
            const i = index(x, y);
            const k = 10 + (p.core ? 15.5 : 8.9) * hot - (p.core ? 13 : 14) * cutoff - 8 * d + 4.3 * n;
            const c = k < 8.5 ? 1 : fire(k);
            if (n + v < 0.15 + 0.63 * end && !hot) continue;
            if (!out[i] || c > out[i] || (v > 0.63 && n + v > 0.55 + 0.66 * end)) out[i] = c;
          }
        }
      }
    }

    // Dust travels in a foreshortened ring. After the shock front passes,
    // the grains spread and rise, leaving a low skirt under the smoke.
    const grit = Array.from({length: 2100}, () => {
      const angle = random() * Math.PI;
      const radius = 1 - 0.72 * random() ** 2;
      return {
        x: radius * Math.cos(angle), y: radius * Math.sin(angle),
        speed: random(), life: random(), offset: signed(), drift: signed(),
      };
    });

    function skirt(out, t) {
      const spread = smooth(6, 12, t);
      const rise = smooth(11, 20, t);
      const reach = 43 + 9 * spread;
      const thickness = 1.23 + 2.2 * spread;
      const erosion = smooth(10, 15, t);
      for (let x = -54; x <= 54; x++) {
        const u = x / reach;
        const h = Math.sqrt(Math.max(0, 1 - u * u));
        if (!h) continue;
        for (let y = -10; y <= 6; y++) {
          const v = (y + h * (1.9 + 3.7 * spread)) / thickness;
          const n = noise(31 * u + 17, v * 2.3 + 0.25 * t);
          const grain = noise(u * 78, y * 1.23 - 0.71 * t);
          if (1 - Math.abs(v) + 0.45 * n + 0.49 * grain < erosion * 2.1) continue;
          out[index(x, y)] = soot(5.1 + 1.8 * n + grain - 1.8 * Math.abs(v) - 2.3 * erosion);
        }
      }
      const density = curve(t, [6, 0.025, 10, 0.17, 13, 0.43, 16, 0.55, 18, 0.44, 20, 0.17, 21, 0]);
      for (const p of grit) {
        if (p.life > density) continue;
        const x = Math.round(p.x * (reach - 3 * rise) + p.drift * (2.2 + 4.6 * rise));
        const h = Math.sqrt(1 - p.x * p.x);
        const y = Math.round(-p.y * (2 + 4 * spread) + p.offset * (2 + 4 * erosion)
          + (p.speed ** 2) * (6 + 37 * rise) * h + rise * (5 + 2 * Math.cos(0.55 * t + p.x * 8)));
        const i = index(x, y);
        if (!out[i]) out[i] = soot(3 + 1.7 * p.offset - rise);
      }
    }

    // Loose soot at the sides is carried up, then left behind as the
    // cloud lifts away. The same particles follow the plume through breakup.
    function fragments(out, t, drift) {
      const lift = smooth(12, 21, t);
      const count = curve(t, [5, 20, 9, 107, 14, 110, 18, 200, 21, 305, 23, 54]);
      for (let j = 0; j < count; j++) {
        const p = grit[grit.length - j - 1];
        const age = (t + p.life * 6) % 6;
        const y = 5 + 57 * lift + p.speed * (68 - lift * 36) + age * (2 - 3.5 * lift);
        const radius = 42 - 9 * smooth(25, 76, y) + age * 1.11;
        const x = drift + Math.sign(p.x) * radius * (1 + 0.23 * p.offset)
          * mix(1, Math.abs(p.drift), lift);
        if (Math.abs(x) > 60) continue;
        const i = index(Math.round(x), Math.round(y));
        if (!out[i]) out[i] = soot(1.7 + p.offset - 0.14 * age);
      }
    }

    // The two fronts overlap in depth. The lower roll blooms through the
    // central jet, stays hot after the crown cools, then rises to meet it.
    function frame(t) {
      const out = new Uint8Array(width * height);
      if (t === 0) {
        flash(out);
        return out;
      }
      if (t <= 3) bowl(out, t);
      const lift = smooth(11, 22, t);
      const drift = wind * smooth(4, 22, t);
      const crownY = curve(t, [1, 47, 3, 53, 6, 60, 10, 67, 14, 70, 18, 74, 23, 82]);
      const crownScale = curve(t, [1, 0.87, 4, 0.96, 8, 0.99, 12, 0.96, 17, 0.84, 23, 0.72]);
      const headHeat = curve(t, [1, 11.9, 2, 13.8, 4, 13.2, 6, 11.42, 9, 9.25, 11, 5.5, 13, 2.16, 15, -5.5]);
      cloud(out, t, head, drift, crownY, crownScale, 0.92 + 0.11 * smooth(2, 9, t) - 0.43 * lift,
        headHeat, curve(t, [14, -0.4, 18, 0, 20, 0.37, 21, 0.84, 22, 1.16, 23, 1.42]));
      if (t >= 3 && t <= 9) burst(out, t);
      if (t >= 4 && t < 14) sparks(out, t);
      if (t >= 6 && t <= 22) {
        const cy = curve(t, [6, 19.5, 8, 26, 11, 32, 14, 38, 17, 49, 21, 74]);
        const heat = curve(t, [6, 14.35, 7, 10.9, 9, 8.85, 11, 7.25, 13, 3.7, 15, -4.5]);
        cloud(out, t, belt, drift * 0.7, cy, 0.99 - 0.32 * lift, 1.04 + 0.14 * smooth(6, 12, t) - 0.48 * lift,
          heat, curve(t, [14, -0.4, 18, 0.18, 20, 0.58, 22, 1.48]));
      }
      if (t >= 6 && t <= 19) {
        const growth = smooth(5, 11, t);
        const rise = smooth(11, 19, t);
        cloud(out, t, dust, 0, -0.6 + 10 * growth + rise * 22, 0.88 + 0.12 * growth - 0.25 * rise,
          0.8 + 0.29 * growth, -10, curve(t, [12, -0.3, 15, 0.03, 16, 0.23, 17, 0.59, 19, 1.56]));
      }
      if (t >= 6 && t < 21) skirt(out, t);
      if (t >= 5) fragments(out, t, drift);
      return out;
    }
    return {frame};
  }

  return {create, width, height, palette, frames: 24, fps: 30};
})();

if (typeof module !== 'undefined') module.exports = Explosion;
