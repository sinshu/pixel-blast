(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const {width, height, frames, fps, palette} = Explosion;
  const stage = byId('stage');
  const canvas = byId('sprite');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const play = byId('play');
  const seek = byId('seek');
  const speed = byId('speed');
  const grid = byId('grid');
  const sheet = byId('sheet');
  const tiles = byId('tiles');
  const ticks = Array.from({length: frames}, () => byId('ticks').appendChild(document.createElement('i')));
  seek.max = frames;

  function resize() {
    const pixelRatio = window.devicePixelRatio || 1;
    const fit = Math.min(stage.clientWidth / 101, stage.clientHeight / height, 8);
    const exact = Math.floor(fit * pixelRatio) / pixelRatio;
    // Prefer a whole number of device pixels per dot. Allow a small fraction
    // on short screens where rounding down would waste much of the view.
    const scale = exact >= fit * 0.86 ? exact : fit;
    canvas.style.width = width * scale + 'px';
    canvas.style.height = height * scale + 'px';
    if (!sheet.hidden) layoutSheet();
  }
  new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  resize();

  // 5 × 7 numerals for the frame counter and playback speed.
  const font = {
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14],
    2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
    4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 16, 30, 1, 1, 30],
    6: [14, 16, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
    8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 1, 14],
    '/': [1, 2, 2, 4, 8, 8, 16], '.': [0, 0, 0, 0, 0, 16, 16],
    '×': [0, 17, 10, 4, 10, 17, 0],
  };
  function print(target, text, x, color) {
    const ctx = target.getContext('2d');
    ctx.fillStyle = color;
    for (const char of text) {
      font[char].forEach((row, y) => {
        for (let bit = 0; bit < 5; bit++) {
          if (row & (16 >> bit)) ctx.fillRect(x + 2 * bit, y * 2, 2, 2);
        }
      });
      x += char === '.' ? 5 : 12;
    }
  }
  const counter = byId('counter');
  print(counter, '/', 30, '#727989');
  print(counter, String(frames), 48, '#a2a8b9');
  function updateSpeed() {
    const label = speed.value + '×';
    const display = byId('speed-glyph');
    display.width = label.length * 12 - 2 - (label.includes('.') ? 7 : 0);
    print(display, label, 0, '#eeeff4');
  }
  updateSpeed();
  speed.addEventListener('change', updateSpeed);

  let generator = Explosion.create(43456);
  const cache = new Array(frames);
  const colors = palette.map(hex => hex ? Number.parseInt(hex.slice(1), 16) : 0);
  function render(index) {
    if (cache[index]) return cache[index];
    const sprite = generator.frame(index);
    const image = context.createImageData(width, height);
    const pixels = image.data;
    for (let i = 0; i < sprite.length; i++) {
      if (!sprite[i]) continue;
      const rgb = colors[sprite[i]];
      pixels[4 * i] = rgb >> 16;
      pixels[4 * i + 1] = (rgb >> 8) & 255;
      pixels[4 * i + 2] = rgb & 255;
      pixels[4 * i + 3] = 255;
    }
    cache[index] = image;
    return image;
  }

  let playing = false;
  let current = 0;
  let lastTime = null;
  let fraction = 0;
  let request = 0;

  // Use the same cached pixels for the sprite sheet and the large preview.
  let filled = 0;
  let sheetRequest = 0;
  let resume = false;
  function layoutSheet() {
    const columns = stage.clientWidth >= 900 ? 13 : stage.clientWidth >= 560 ? 8 : 4;
    const rows = Math.ceil(frames / columns);
    const fit = sheet.clientHeight * width / (height * rows);
    const cell = Math.floor(Math.min(sheet.clientWidth / columns, Math.max(74, fit)));
    tiles.style.setProperty('--columns', columns);
    tiles.style.width = cell * columns + 'px';
    markFrame();
  }

  function drawSheet() {
    // Leave time for input when opening a new seed before its first loop ends.
    const deadline = performance.now() + 10;
    while (filled < frames) {
      const tile = tiles.children[filled].firstElementChild;
      tile.getContext('2d').putImageData(render(filled), 0, 0);
      filled++;
      if (performance.now() >= deadline) {
        sheetRequest = requestAnimationFrame(drawSheet);
        break;
      }
    }
  }

  function markFrame() {
    const previous = tiles.querySelector('[aria-current]');
    if (previous) {
      previous.removeAttribute('aria-current');
      previous.tabIndex = -1;
    }
    const tile = tiles.children[current];
    tile.setAttribute('aria-current', 'true');
    tile.tabIndex = 0;
    if (tiles.contains(document.activeElement)) tile.focus({preventScroll: true});
    tile.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  function buildSheet() {
    for (let i = 0; i < frames; i++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.dataset.frame = String(i + 1).padStart(2, '0');
      button.setAttribute('aria-label', (i + 1) + 'コマ目を拡大');
      const image = document.createElement('canvas');
      image.width = width;
      image.height = height;
      button.appendChild(image);
      button.addEventListener('click', () => {
        closeSheet();
        show(i);
        grid.focus({preventScroll: true});
      });
      tiles.appendChild(button);
    }
  }

  function closeSheet() {
    cancelAnimationFrame(sheetRequest);
    grid.setAttribute('aria-pressed', 'false');
    grid.title = 'スプライトシート（S）';
    sheet.hidden = true;
    canvas.hidden = false;
  }

  function toggleSheet() {
    if (!sheet.hidden) {
      closeSheet();
      if (resume) setPlaying(true);
      return;
    }
    resume = playing;
    setPlaying(false);
    grid.setAttribute('aria-pressed', 'true');
    grid.title = '1コマ表示に戻る（S）';
    canvas.hidden = true;
    sheet.hidden = false;
    if (!tiles.childElementCount) buildSheet();
    layoutSheet();
    drawSheet();
  }

  function show(index) {
    const previous = current;
    current = (index + frames) % frames;
    context.putImageData(render(current), 0, 0);
    if (!sheet.hidden) {
      resume = false;
      markFrame();
    }
    seek.value = current + 1;
    for (let k = Math.min(previous, current); k <= Math.max(previous, current); k++) {
      ticks[k].className = k === current ? 'here' : k < current ? 'done' : '';
    }
    counter.getContext('2d').clearRect(0, 0, 24, 14);
    print(counter, String(current + 1).padStart(2, '0'), 0, '#eeeff4');
  }

  function tick(time) {
    if (lastTime !== null) {
      fraction += (time - lastTime) * fps * Number(speed.value) / 1000;
      const steps = Math.floor(fraction + 0.0001);
      if (steps > 0) {
        show(current + steps);
        fraction -= steps;
      }
    }
    lastTime = time;
    request = requestAnimationFrame(tick);
  }

  function setPlaying(value) {
    if (value && !sheet.hidden) closeSheet();
    playing = value;
    play.classList.toggle('paused', !playing);
    const action = playing ? '一時停止' : '再生';
    play.setAttribute('aria-label', action);
    play.title = action + '（Space）';
    cancelAnimationFrame(request);
    fraction = 0;
    lastTime = null;
    if (playing) request = requestAnimationFrame(tick);
  }

  function step(direction) {
    setPlaying(false);
    show(current + direction);
  }

  function reroll() {
    generator = Explosion.create(Math.floor(Math.random() * 0x100000000));
    cache.fill(null);
    cancelAnimationFrame(sheetRequest);
    for (let i = 0; i < filled; i++) {
      tiles.children[i].firstElementChild.getContext('2d').clearRect(0, 0, width, height);
    }
    filled = 0;
    // Keep a paused pose for comparisons, unless the blast is off screen.
    show(playing ? 0 : (current >= frames - 3 ? 14 : current));
    setPlaying(playing);
    if (!sheet.hidden) drawSheet();
  }

  grid.addEventListener('click', toggleSheet);
  play.addEventListener('click', () => setPlaying(!playing));
  byId('prev').addEventListener('click', () => step(-1));
  byId('next').addEventListener('click', () => step(1));
  byId('roll').addEventListener('click', reroll);
  seek.addEventListener('pointerdown', () => setPlaying(false));
  seek.addEventListener('input', () => {
    setPlaying(false);
    show(Number(seek.value) - 1);
  });
  stage.addEventListener('click', event => {
    if (event.target !== stage) return;
    show(0);
    setPlaying(true);
  });
  document.addEventListener('visibilitychange', () => { lastTime = null; });
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target === speed) return;
    switch (event.code) {
      case 'Space':
        if (tiles.contains(event.target)) return;
        if (!event.repeat) setPlaying(!playing);
        break;
      case 'KeyS':
        if (!event.repeat) toggleSheet();
        break;
      case 'ArrowLeft': step(-1); break;
      case 'ArrowRight': step(1); break;
      case 'KeyR':
        if (!event.repeat) reroll();
        break;
      default: return;
    }
    event.preventDefault();
  });

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  show(reducedMotion ? 14 : 0);
  setPlaying(!reducedMotion);
})();
