const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, width, height, palette, frames, fps } = require('../explosion.js');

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

test('the ground flash expands beyond the jet, fragments and clears', () => {
  for (const seed of [43456, 0, 555]) {
    const generator = create(seed);
    function skirt(frame) {
      const data = generator.frame(frame - 1);
      let reach = 0, area = 0;
      for (let i = 148 * width; i < data.length; i++) {
        const distance = Math.abs(i % width - width / 2);
        if (data[i] < 7 || distance <= 24) continue;
        reach = Math.max(reach, distance);
        area++;
      }
      return {reach, area};
    }
    const start = skirt(5), peak = skirt(7), fading = skirt(9);
    assert.ok(start.reach > 0 && peak.reach > start.reach);
    assert.ok(fading.reach > peak.reach && fading.area < peak.area);
    assert.equal(skirt(12).area, 0);
  }
});

test('the fading smoke has a rounded crown with room above it', () => {
  for (const seed of [43456, 0, 32302]) {
    const data = create(seed).frame(43);
    // Ignore isolated specks when tracing the top of the cloud.
    const profile = Array.from({length: width}, (_, x) => {
      for (let y = 0; y < height - 2; y++) {
        const i = y * width + x;
        if (data[i] && data[i + width] && data[i + width * 2]) return y;
      }
      return undefined;
    });
    const average = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
    const center = profile.slice(56, 72).filter(Number.isFinite);
    const sides = profile.slice(40, 48).concat(profile.slice(80, 88)).filter(Number.isFinite);
    assert.ok(Math.min(...profile.filter(Number.isFinite)) > 2);
    assert.ok(average(center) + 3 < average(sides));
  }
});

test('sprites stay inside the canvas and go from flash to smoke to empty', () => {
  assert.equal(fps, 30);
  for (const seed of [43456, 0, 0xffffffff]) {
    const generator = create(seed);
    const states = [];
    for (let f = 0; f < frames; f++) {
      const data = generator.frame(f);
      assert.equal(data.length, width * height);
      const counts = Array(palette.length).fill(0);
      for (let i = 0; i < data.length; i++) {
        const c = data[i];
        if (c === 0) continue;
        assert.ok(c < palette.length);
        assert.ok(i >= width && i < data.length - width && i % width > 0 && i % width < width - 1);
        counts[c]++;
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
    assert.deepEqual(states.at(-1), {smoke: 0, fire: 0, white: 0});
  }
});
