const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, width, height, palette, frames, fps } = require('../explosion.js');

const seeds = [43456, 0, 555, 0xffffffff];

test('scrubbing the explosion backwards reproduces sequential playback', () => {
  const player = create(43456);
  const sequence = Array.from({length: frames}, (_, i) => player.frame(i));
  const scrub = create(43456);
  for (let i = frames - 1; i >= 0; i--) {
    assert.deepEqual(scrub.frame(i), sequence[i]);
  }
  assert.notDeepEqual(create(43457).frame(8), sequence[8]);
});

test('all 26 poses fit the sprite and use opaque palette entries or transparency', () => {
  assert.equal(frames, 26);
  assert.equal(fps, 30);
  assert.equal(palette[0], null);
  for (const seed of seeds) {
    const generator = create(seed);
    for (let t = 0; t < frames; t++) {
      const data = generator.frame(t);
      assert.equal(data.length, width * height);
      assert.ok(data.some(Boolean));
      data.forEach((pixel, i) => {
        if (!pixel) return;
        assert.ok(pixel < palette.length);
        assert.ok(i >= width && i < data.length - width && i % width > 0 && i % width < width - 1);
      });
    }
  }
});

// Measure the two materials independently so a change to the smoke cannot
// hide a missing fireball or shift the measured center of the flame.
function measure(data) {
  let fire = 0, bright = 0, hotY = 0, hot = 0;
  let upperSmoke = 0, lowerSmoke = 0, area = 0, isolated = 0;
  data.forEach((pixel, i) => {
    if (!pixel) return;
    const y = Math.floor(i / width) - height / 2;
    area++;
    if (pixel < 8) {
      if (y < -19) upperSmoke++;
      if (y > 10) lowerSmoke++;
    } else {
      fire++;
      if (pixel >= 15) bright++;
      if (pixel >= 12) {
        hotY += y;
        hot++;
      }
    }
    if (!data[i - 1] && !data[i + 1] && !data[i - width] && !data[i + width]) isolated++;
  });
  return {fire, bright, center: hot ? hotY / hot : null, upperSmoke, lowerSmoke, area, isolated};
}

test('a compact fireball flares up, then rolls down as the smoke rises', () => {
  for (const seed of seeds) {
    const {frame} = create(seed);
    const start = measure(frame(0)), peak = measure(frame(8)), roll = measure(frame(16));
    assert.ok(start.fire > 1200 && start.lowerSmoke > 800);
    assert.ok(peak.bright > 2 * start.bright && peak.center < start.center);
    assert.ok(roll.bright > 100 && roll.center > peak.center + 6);
    assert.ok(roll.upperSmoke > peak.upperSmoke && roll.lowerSmoke < peak.lowerSmoke);
  }
});

test('the last red embers break up into sparse individual dots', () => {
  for (const seed of seeds) {
    const {frame} = create(seed);
    const embers = measure(frame(21));
    assert.ok(embers.fire > 300 && embers.bright < 25 && embers.upperSmoke > 100);
    let previous = embers;
    for (let t = 22; t < frames; t++) {
      const current = measure(frame(t));
      assert.ok(current.area < previous.area);
      previous = current;
    }
    assert.ok(previous.area < 150 && previous.isolated > previous.area * 0.4);
    assert.equal(previous.bright, 0);
  }
});
