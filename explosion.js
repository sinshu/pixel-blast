/* Normal explosion. Coordinates are sprite pixels relative to the blast center. */
const Explosion = (() => {
  'use strict';

  const width = 100, height = 100, frames = 26;
  const palette = [
    null,
    '#100800', '#201808', '#382818', '#504030', '#685848', '#807060', '#a09880',
    '#280000', '#580000', '#881808', '#b83808', '#d85818', '#e87828',
    '#f89038', '#f8b050', '#ffd070', '#ffe888', '#fff8a8', '#fff8e8',
  ];
  const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
  const mix = (a, b, t) => a + (b - a) * t;
  function smooth(a, b, t) {
    const u = clamp((t - a) / (b - a));
    return u * u * (3 - 2 * u);
  }
  function curve(t, keys) {
    for (let i = 2; i < keys.length; i += 2) {
      if (t < keys[i]) return mix(keys[i - 1], keys[i + 1],
        clamp((t - keys[i - 2]) / (keys[i] - keys[i - 2])));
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

  // Centers, horizontal/vertical radii and depth. Each group moves in its
  // own space; smaller rolls turn across the surface of these large ones.
  const billows = [
    [1, 0, 25, 15, -18],
    [-19, -1, 9, 10, -1], [-13, -8, 9, 9, 0],
    [-1, -10, 11, 9, 1], [11, -9, 10, 9, 0], [19, -3, 9, 9, -1],
    [-17, 6, 10, 9, 3], [-7, 2, 11, 11, 7],
    [6, 6, 12, 11, 4], [16, 4, 9, 9, 1],
  ];
  const underside = [
    [-2, 0, 30, 21, -20], [-17, 2, 11, 14, -3], [19, -3, 11, 13, -1],
    [12, 10, 12, 11, 0], [-6, 7, 15, 14, 2], [3, -6, 11, 14, 2],
  ];
  const rising = [
    [0, 3, 17, 15, -9], [9, 0, 9, 10, 1], [3, -8, 9, 8, 3],
    [-7, -8, 10, 8, 1], [-14, -3, 8, 9, 2], [0, 2, 11, 10, 5],
    [11, 11, 8, 10, 2], [11, 22, 8, 10, 1], [9, 31, 8, 9, 3],
  ];
  const rolling = [
    [-25, -5, 9, 9, 1], [-21, 3, 9, 9, 3], [-10, 6, 11, 9, -1],
    [0, 5, 10, 8, 2], [10, 8, 9, 8, -1], [19, 7, 9, 7, 1],
    [25, 2, 7, 7, -2], [-13, -2, 9, 8, 4],
    [30, -9, 5, 6, 1], [32, -19, 5, 7, 1], [30, -27, 5, 7, -2],
  ];

  function create(seed) {
    const random = randomSource(seed);
    const noise = noiseSource(random);
    const signed = () => 2 * random() - 1;
    function cluster(layout) {
      return layout.map(([x, y, rx, ry, z]) => ({
        x: x + 1.6 * signed(), y: y + 1.5 * signed(), z: z + 1.2 * signed(),
        rx: rx * (1 + 0.09 * signed()), ry: ry * (1 + 0.09 * signed()),
        phase: random() * 6.28, speed: 0.23 + 0.1 * signed(),
        rolls: Array.from({length: z < -8 ? 0 : 4}, (_, i) => ({
          angle: i * Math.PI / 2 + signed() * 0.45, phase: random() * 6.28,
          radius: 0.33 + random() * 0.23,
        })),
      }));
    }
    const cap = cluster(billows), base = cluster(underside);
    const back = cluster(rising), front = cluster(rolling);
    const [center] = cluster([[0, 4, 11, 11, 6]]);
    cap.push(center);
    front.push(...cluster([[-3, 2, 11, 10, -3]]));

    function shape(group, t) {
      const puffs = [];
      const lift = smooth(3, 14, t);
      const split = smooth(13, 21, t);
      for (const p of group) {
        const a = p.phase + t * p.speed;
        let x = p.x + 1.7 * Math.cos(a), y = p.y + 1.9 * Math.sin(a);
        const z = p.z + 2 * Math.cos(a - 1);
        let scale = 1 + 0.09 * Math.sin(a + 1);
        if (group === cap) {
          // The luminous front rolls over the lower red folds. Its left
          // and right halves separate as it burns down to two embers.
          const tumble = t * 0.39 + p.x * 0.15;
          x += 2.2 * Math.cos(tumble) - 1.7 * Math.sin(t * 0.51 + p.y * 0.29);
          x *= 1 - 0.086 * Math.sin(t * 0.32 - 0.3) * (1 - lift);
          y += 2.7 * Math.sin(tumble) + lift * 2 + 1.7 * Math.cos(t * 0.68 + p.y * 0.2);
          y -= (2.6 - 0.6 * lift) * smooth(22, 0, Math.abs(x));
          y += smooth(8, 20, Math.abs(x)) * (3.2 * lift - 1.5);
          x = mix(x, p.x < 0 ? -11 + 0.7 * (x + 11) : 10 + 0.66 * (x - 12), split);
          y = mix(y, 0.42 * y + (p.x < 0 ? -2.5 : 3.5), split);
          scale *= 1 - split * (p.x < 0 ? 0.29 : 0.11);
          if (p.z < -10) scale *= 1 - split;
          if (p === center) {
            x = 3 * Math.sin(t * 0.37);
            y = 2 + 3 * Math.sin(t * 0.56);
            scale *= smooth(2, 10, t) * (1 - smooth(16, 21, t));
          }
        } else if (group === base) {
          x += 2.7 * Math.sin(t * 0.52 + p.y * 0.21);
          y += 3 * Math.sin(t * 0.46 + p.x * 0.12);
        } else if (group === back && p.y > 5) {
          const withdraw = smooth(9, 18, t);
          x += lift * (7 + p.y * 0.16) - 19 * withdraw;
          y += lift * (0.27 * p.y) - 1.13 * p.y * withdraw;
          scale *= 1 - 0.75 * withdraw;
        } else if (group === front) {
          const curl = smooth(0, 9, t);
          const left = smooth(-6, -24, p.x);
          x += lift * (4 - 0.15 * p.x) - left * 2 * Math.sin(t * 0.49);
          y += 2.3 * Math.sin(p.x * 0.15 + t * 0.39) - 4 * left * curl + 1.7 * lift;
          if (p.y < -8) {
            x -= 2 * lift;
            y -= 5 * lift;
            scale *= 1 - 0.84 * smooth(9, 17, t);
          }
          scale *= 1 - (0.09 * lift + 0.68 * split) * smooth(7, 23, p.x);
        }
        scale = Math.max(0.01, scale);
        const rx = p.rx * scale, ry = p.ry * scale, r = (rx + ry) / 2;
        puffs.push({x, y, z, rx, ry, r});
        for (const c of p.rolls) {
          const spin = c.phase + t * 0.35;
          const angle = c.angle + a * 0.84 + 0.25 * Math.sin(spin);
          const orbit = 0.62 + 0.12 * Math.cos(spin);
          const size = c.radius * (1 + 0.14 * Math.sin(spin));
          puffs.push({
            x: x + rx * orbit * Math.cos(angle), y: y + ry * orbit * Math.sin(angle),
            z: z + r * (0.52 + 0.23 * Math.sin(spin)),
            rx: rx * size, ry: ry * size, r: r * size,
          });
        }
      }
      return puffs;
    }

    // Index the ellipsoids in local space. A warped pixel only needs to
    // intersect the rolls touching its scanline.
    const rows = Array.from({length: height}, () => []);
    function indexRows(puffs) {
      for (const row of rows) row.length = 0;
      for (const puff of puffs) {
        if (puff.r < 0.25) continue;
        const start = Math.max(0, Math.floor(puff.y - puff.ry) + height / 2);
        const end = Math.min(height, Math.ceil(puff.y + puff.ry) + height / 2);
        for (let j = start; j < end; j++) rows[j].push(puff);
      }
    }

    const relief = new Float32Array(width * height);
    const tones = new Float32Array(width * height);

    // Keep each cinder attached to the same moving roll between frames.
    function motes(count) {
      return Array.from({length: count}, () => {
        const angle = random() * Math.PI * 2;
        return {
          u: Math.cos(angle), v: Math.sin(angle), speed: 0.5 + random() * 2.5,
          age: 5 * random(), puff: random(), spread: random(), color: random(),
        };
      });
    }

    // The keys alternate between frame number and the active particle count.
    const showers = new Map([
      [front, [0, 72, 6, 192, 12, 395, 16, 470, 19, 270, 21, 75, 23, 0]],
      [back, [0, 10, 7, 55, 14, 140, 18, 285, 21, 165, 24, 0]],
      [cap, [14, 0, 19, 255, 22, 450, 25, 68]],
    ].map(([group, keys]) => [group, {
      keys, particles: motes(Math.max(...keys.filter((_, i) => i % 2))),
    }]));

    function scatter(out, t, puffs, group, cx, cy, sx, sy, tilt, loss) {
      const fire = group === cap;
      const {keys, particles} = showers.get(group);
      const amount = curve(t, keys);
      for (let j = 0; j < amount; j++) {
        const m = particles[j];
        const age = (t + m.age) % 5;
        const puff = puffs[Math.floor(m.puff * puffs.length)];
        const r = 0.84 + 0.46 * m.spread - 0.6 * clamp(loss);
        const spread = age * m.speed * (fire ? 0.87 : 0.73);
        const dx = (puff.x + r * m.u * puff.rx) * sx;
        const dy = (puff.y + r * m.v * puff.ry) * sy + dx * tilt;
        const x = Math.round(width / 2 + cx + dx + m.u * spread);
        const y = Math.round(height / 2 + cy + dy + (m.v - (group === back ? 0.4 : 0)) * spread);
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        const i = y * width + x;
        if (!out[i]) out[i] = fire && m.color > 0.6 ? 8 : 1 + Math.floor(m.color * 2.3);
      }
    }

    function layer(out, t, group, cx, cy, sx, sy, tilt, heat, loss) {
      const puffs = shape(group, t);
      if (showers.has(group)) scatter(out, t, puffs, group, cx, cy, sx, sy, tilt, loss);
      if (loss > 2.1) return;
      indexRows(puffs);
      const hot = group === cap || group === base;
      const dark = group === base;
      const offset = hot ? 64 : 0;
      const spin = dark ? 2.5 + 1.6 * Math.sin(t * 0.6) : 1.13 * Math.sin(t * 0.5 + 1);
      const axis = dark ? 5 * Math.sin(t * 0.4) : 9 * Math.sin(0.27 * t);
      const bottom = group === front;
      relief.fill(0);
      const debris = smooth(2, 13, t);
      const warp = (dark ? 1.65 : bottom ? 1.34 : 1.06) + (hot ? 1.42 : 2.13) * clamp(loss);
      const speckle = hot ? (dark ? 0.18 : 0.02) : (bottom ? 0.32 + 0.4 * debris : 0.12 + 0.23 * debris);
      for (let row = 1; row < height - 1; row++) {
        const y = row - height / 2 - cy;
        for (let col = 1; col < width - 1; col++) {
          const x = col - width / 2 - cx;
          const u = x / sx;
          const v = (y - tilt * x) / sy;
          if (Math.abs(u) > 46 || v < -45 || v > 50) continue;
          const a = u + offset + 0.45 * t, b = v + (hot ? -1.2 : 1.4) * t;
          const large = noise(a * 0.134, b * 0.143);
          const fine = noise(a * 0.422, b * 0.397);
          const grain = noise(a * 0.94, b * 0.96);
          let px = u + warp * (1.84 * large + 0.65 * fine + (hot ? 0.26 : 0.47) * grain);
          let py = v + warp * (1.86 * noise(a * 0.12, b * 0.13 + 80)
            + 0.72 * noise(a * 0.38 + 72, b * 0.39) - 0.23 * grain);
          // A tighter eddy rolls over the wide curl in the red underside.
          if (hot) {
            const dx = px - axis, dy = py - (dark ? 7 : 3);
            const turn = spin * clamp(1 - (dx * dx + dy * dy) / (dark ? 650 : 365)) ** 2;
            px += dx * (Math.cos(turn) - 1) - dy * Math.sin(turn);
            py += dx * Math.sin(turn) + dy * (Math.cos(turn) - 1);
          }

          const scanline = rows[Math.floor(py) + height / 2];
          if (!scanline || !scanline.length) continue;
          // Blend nearby surfaces in depth before quantizing their lighting.
          let depth = -100, light = 0, cover = 0;
          for (const p of scanline) {
            const dx = (px - p.x) / p.rx;
            if (Math.abs(dx) > 1) continue;
            const dy = (py - p.y) / p.ry;
            const d = 1 - dx * dx - dy * dy;
            if (d <= 0) continue;
            const nz = Math.sqrt(d);
            const z = p.z + p.r * nz - 5 * (1 - nz) ** 3;
            const f = clamp(0.5 + (z - depth) * 0.4);
            if (!f) continue;
            depth = mix(depth, z, f) + 1.25 * f * (1 - f);
            light = mix(light, nz * 0.83 - dx * 0.32 - dy * 0.46, f);
            cover = mix(cover, nz, f);
          }
          if (depth === -100) continue;
          const ripple = noise(px * 0.26 + 18, py * 0.24 - t * 0.25);
          const edge = (1 - cover) ** 2;
          const core = smooth(0, 15, depth);
          // The exposed rim breaks up before the sheltered folds under the fire.
          const rim = bottom ? 0.073 * Math.max(0, v - 9) + 0.03 * Math.max(0, u - 19)
            - 0.24 * smooth(17, 5, Math.abs(u)) * smooth(13, 5, v) : 0;
          const erosion = loss + rim + (0.51 + speckle) * edge + 0.3 * large + 0.18 * fine
            + (0.19 + 0.48 * clamp(loss) + speckle * 0.6) * grain - (hot ? 0.46 : 0.26) * core;
          if (erosion > 0.74) continue;
          if (dark && y + 2 * large + grain > 21) continue;
          const shade = light - 0.48 * edge + 0.1 * large + 0.13 * ripple
            + 0.1 * fine + 0.064 * grain;
          const i = row * width + col;
          relief[i] = depth + 45 + 0.65 * fine + 1.3 * ripple;
          if (hot) {
            const under = smooth(1, 15, v + 3 * large);
            const highlight = 2.93 * smooth(0.93, 1.03, light + 0.06 * ripple + 0.048 * fine);
            let value = heat + shade * 6.55 - 0.016 * u - 1.68 * under - 0.9 * edge + highlight;
            value -= 0.002 * (u * u + v * v);
            if (dark) {
              value += 2.3 * ripple + 1.12 * fine + 0.84 * Math.sin(0.86 * px + 0.33 * py + t)
                - 0.25 * Math.max(0, y - 11);
            } else {
              value += 0.39 * ripple + 0.49 * fine + 0.18 * grain;
            }
            tones[i] = value;
          } else {
            const shadow = bottom ? 1.4 + 0.013 * v + 0.015 * u : 0.32 + 0.06 * v + 0.02 * u;
            tones[i] = 0.83 + 6.6 * shade + 0.58 * fine + 0.45 * grain - shadow;
          }
        }
      }
      shadeLayer(out, hot, loss);
    }

    function shadeLayer(out, hot, loss) {
      // A narrow contact shadow where one roll cuts in front of another.
      // Use a broken ink line at the silhouette, strongest on the unlit side.
      for (let i = width; i < relief.length - width; i++) {
        const z = relief[i];
        if (!z) continue;
        const l = relief[i - 1], r = relief[i + 1], up = relief[i - width], down = relief[i + width];
        const shadow = Math.max(0, l - z, up - z, r - z - 1, down - z - 1);
        const occlusion = Math.min(3.6, shadow * 0.81);
        let k = tones[i] - occlusion;
        if (!l || !r || !up || !down) {
          k -= (r && down ? 2.15 : 4.8) + clamp(loss) * 2;
        }
        out[i] = hot ? clamp(Math.round(k), 8, 19) : clamp(Math.round(k), 1, 7);
      }
    }

    function frame(t) {
      const out = new Uint8Array(width * height);
      const rise = smooth(0, 11, t);
      const late = smooth(11, 22, t);
      const lean = 1 - smooth(0, 13, t);
      const cy = curve(t, [0, -6, 4, -10, 8, -11, 12, -7, 17, 0.2, 22, 6, 25, 3]);
      const sx = curve(t, [0, 0.91, 4, 1, 8, 1.06, 12, 1.03, 17, 1.1, 23, 0.9, 25, 0.74]);
      const sy = curve(t, [0, 0.88, 5, 1.02, 11, 0.98, 17, 0.81, 23, 0.76, 25, 0.6]);
      const heat = curve(t, [0, 9.7, 4, 10.75, 9, 12.03, 14, 11.32, 17, 8.8, 19, 6.4, 22, 4.35, 25, 1]);
      // Back to front. The smoke rises while the luminous face turns
      // downwards. Each layer has its own erosion curve (last argument).
      layer(out, t, back, 14 - 7 * rise - 6 * late, -8 - 14 * smooth(0, 5, t) - 4 * late,
        1.04 - 0.2 * late, 0.94 + 0.08 * rise - 0.32 * late, -0.12, 0, (t - 12.3) * 0.128);
      layer(out, t, base, 0, 7 - 5 * rise,
        1 - 0.08 * rise - 0.3 * late, 0.94 - 0.28 * late, -0.2 * lean,
        6.94 - 3 * late, (t - 10.7) * 0.25);
      layer(out, t, cap, -3 + 2 * rise, cy, sx, sy, -0.21 * (1 - smooth(0, 6, t)) + 0.06 * late,
        heat, curve(t, [15, 0, 20, 0.48, 22, 0.89, 25, 1.91]));
      layer(out, t, front, -1 - 2 * rise, 18 - 4 * rise - 2 * late,
        1 - 0.2 * late, 0.89 + 0.13 * rise, 0.07 * rise, 0,
        curve(t, [0, -0.35, 9, 0.05, 14, 0.34, 18, 0.92, 22, 1.86]));
      return out;
    }
    return {frame};
  }
  return {create, width, height, palette, frames, fps: 30};
})();

if (typeof module !== 'undefined') module.exports = Explosion;
