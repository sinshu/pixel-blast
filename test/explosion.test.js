const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, width, height, palette, frames, fps } = require('../explosion.js');

const seeds = [43456, 0, 555, 0xffffffff];

test('every pose is reproducible when jumping backwards through the blast', () => {
  const player = create(43456);
  const playback = Array.from({length: frames}, (_, i) => player.frame(i));
  const scrub = create(43456);
  for (let i = frames - 1; i >= 0; i--) {
    assert.deepEqual(scrub.frame(i), playback[i]);
  }
  assert.notDeepEqual(create(43457).frame(8), playback[8]);
});

test('the 24 frames leave a transparent border around the tallest rays and widest dust', () => {
  assert.equal(frames, 24);
  assert.equal(fps, 30);
  assert.equal(palette[0], null);
  for (const seed of seeds) {
    const generator = create(seed);
    for (let t = 0; t < frames; t++) {
      const pixels = generator.frame(t);
      assert.equal(pixels.length, width * height);
      assert.ok(pixels.some(Boolean));
      pixels.forEach((color, i) => {
        if (!color) return;
        assert.ok(color < palette.length);
        assert.ok(i >= width && i < pixels.length - width && i % width > 0 && i % width < width - 1,
          `clipped seed ${seed} frame ${t} at ${i}`);
      });
    }
  }
});

// The upper and lower fire fronts cool at different rates. Count flame
// separately from the dust rolling in front of it and the lifted black smoke.
function measure(pixels) {
  let area = 0, white = 0, top = height, ground = 0, farDust = 0;
  let crown = 0, belt = 0, smoke = 0, isolated = 0, sumY = 0;
  pixels.forEach((color, i) => {
    if (!color) return;
    const x = i % width - width / 2;
    const y = Math.floor(i / width);
    area++;
    sumY += y;
    top = Math.min(top, y);
    if (color === palette.length - 1) white++;
    if (color >= 8) {
      if (y < 65) crown++;
      else belt++;
    } else if (y > 105) {
      ground++;
      if (Math.abs(x) >= 40) farDust++;
    } else if (y < 65) {
      smoke++;
    }
    if (!pixels[i - 1] && !pixels[i + 1] && !pixels[i - width] && !pixels[i + width]) isolated++;
  });
  return {area, white, top, ground, farDust, crown, belt, smoke, isolated, center: sumY / area};
}

test('the low flash erupts into tall rays, then two fiery banks and a widening dust ring', () => {
  for (const seed of seeds) {
    const {frame} = create(seed);
    const flash = measure(frame(0)), jet = measure(frame(5)), peak = measure(frame(8));
    assert.ok(flash.white > 800 && flash.ground === 0);
    assert.ok(jet.white > flash.white && jet.top < flash.top - 35);
    assert.ok(peak.crown > 2000 && peak.belt > 2500 && peak.white < jet.white / 4);
    assert.ok(peak.ground > 800 && peak.farDust > 0);
    const cooling = measure(frame(11));
    assert.ok(cooling.smoke > 1000 && cooling.belt > cooling.crown);
    assert.ok(cooling.farDust > peak.farDust);
  }
});

test('embers go dark before the cloud lifts off and disintegrates', () => {
  for (const seed of seeds) {
    const {frame} = create(seed);
    const embers = measure(frame(13));
    assert.ok(embers.crown + embers.belt > 500 && embers.white === 0);
    let previous = measure(frame(15));
    assert.ok(previous.ground > 800 && previous.smoke > 2000);
    for (let t = 16; t < frames; t++) {
      const current = measure(frame(t));
      assert.equal(current.crown + current.belt, 0);
      assert.ok(current.area < previous.area);
      if (t === 19) assert.ok(current.smoke > 1800 && current.ground > 100);
      previous = current;
    }
    assert.equal(previous.ground, 0);
    assert.ok(previous.center < height / 3 && previous.area < 250);
    assert.ok(previous.isolated > previous.area / 3);
  }
});
