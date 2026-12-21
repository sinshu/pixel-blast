/**
 * Pixel Blast プレイヤー & カスタマイズ UI。
 *
 * 爆発タイプ（レジストリ登録済みジェネレーター）の切り替え、
 * プリセット選択、パラメータ調整、スプライトシート表示、30fps 再生を担当します。
 *
 * 高速化設計:
 * - 各コマのパレット番号配列 (indexCache) と RGBA ImageData (imageCache) を分離して保持します。
 * - 色関連パラメータ (affects: 'palette') のみを変更した場合は、
 *   重い流体・雲シミュレーションをやり直さず、indexCache を使って即座に再着色します。
 */
(() => {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const { paletteToRgbInts } = window.PixelBlast.color;

  // DOM 要素参照
  const stage = byId('stage');
  const canvas = byId('sprite');
  const context = canvas.getContext('2d');
  const playBtn = byId('play');
  const seek = byId('seek');
  const speed = byId('speed');
  const gridBtn = byId('grid');
  const sheet = byId('sheet');
  const tiles = byId('tiles');
  const ticksWrap = byId('ticks');
  const counter = byId('counter');

  // カスタマイズパネル要素
  const customizeBtn = byId('customize');
  const panel = byId('panel');
  const panelCloseBtn = byId('panel-close');
  const typeSelect = byId('explosion-type');
  const typeMeta = byId('type-meta');
  const typeDescription = byId('type-description');
  const presetList = byId('preset-list');
  const presetStatus = byId('preset-status');
  const paletteBar = byId('palette-bar');
  const paletteCount = byId('palette-count');
  const paramGroups = byId('param-groups');
  const seedDisplay = byId('seed-display');
  const resetParamsBtn = byId('reset-params');

  const GROUP_LABELS = {
    color: 'カラー',
    shape: '形状・物理',
    timing: 'タイミング',
    other: 'その他',
  };

  // 5 × 7 ドットフォント（フレームカウンタ・速度表示用）
  const PIXEL_FONT = {
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14],
    2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
    4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 16, 30, 1, 1, 30],
    6: [14, 16, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
    8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 1, 14],
    '/': [1, 2, 2, 4, 8, 8, 16], '.': [0, 0, 0, 0, 0, 16, 16],
    '×': [0, 17, 10, 4, 10, 17, 0],
  };

  function printPixelText(target, text, x, color) {
    const ctx = target.getContext('2d');
    ctx.fillStyle = color;
    for (const char of text) {
      const glyph = PIXEL_FONT[char];
      if (!glyph) continue;
      glyph.forEach((row, y) => {
        for (let bit = 0; bit < 5; bit++) {
          if (row & (16 >> bit)) ctx.fillRect(x + 2 * bit, y * 2, 2, 2);
        }
      });
      x += char === '.' ? 5 : 12;
    }
  }

  function updateSpeedGlyph() {
    const label = speed.value + '×';
    const display = byId('speed-glyph');
    display.width = label.length * 12 - 2 - (label.includes('.') ? 7 : 0);
    printPixelText(display, label, 0, '#eeeff4');
  }

  // アクティブな爆発タイプと状態
  let activeTypeId = Explosion.getDefaultTypeId();
  let activeType = Explosion.getType(activeTypeId);
  let activePresetId = activeType.presets[0] ? activeType.presets[0].id : null;
  let activeSeed = activeType.defaultSeed;
  let activeParams = Explosion.resolveParams(activeTypeId, { preset: activePresetId });
  let activePalette = Explosion.resolvePalette(activeTypeId, { params: activeParams });
  let activeRgbPalette = paletteToRgbInts(activePalette);
  let generator = Explosion.createByType(activeTypeId, { seed: activeSeed, params: activeParams });

  // キャンバス寸法・タイムライン・キャッシュ（タイプ変更時に再初期化される）
  let width = activeType.canvas.width;
  let height = activeType.canvas.height;
  let displayWidth = activeType.canvas.displayWidth;
  let frames = activeType.frames;
  let fps = activeType.fps;
  let previewFrame = activeType.previewFrame;
  let ticks = [];
  let indexCache = new Array(frames).fill(null);
  let imageCache = new Array(frames).fill(null);

  // パラメータUIの入力要素参照マップ（プリセット適用やリセット時の同期用）
  const paramControls = new Map();

  // 再生・シート状態
  let playing = false;
  let current = 0;
  let lastTime = null;
  let fraction = 0;
  let rafId = 0;
  let filledTiles = 0;
  let sheetRafId = 0;
  let resumeAfterSheet = false;

  /**
   * 現在の爆発タイプに合わせてキャンバス寸法・目盛り・カウンタ・シートを再構築します。
   */
  function applyTypeLayout() {
    width = activeType.canvas.width;
    height = activeType.canvas.height;
    displayWidth = activeType.canvas.displayWidth || width;
    frames = activeType.frames;
    fps = activeType.fps;
    previewFrame = activeType.previewFrame || 0;

    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('aria-label', `${activeType.name}のドット絵爆発アニメーション`);

    // タイムライン目盛りを再構築
    ticksWrap.innerHTML = '';
    ticks = Array.from({ length: frames }, () => ticksWrap.appendChild(document.createElement('i')));
    seek.max = frames;

    // カウンタ全体を再描画（"/ 52" の分母部分）
    const counterCtx = counter.getContext('2d');
    counterCtx.clearRect(0, 0, counter.width, counter.height);
    printPixelText(counter, '/', 30, '#727989');
    printPixelText(counter, String(frames).padStart(2, '0'), 48, '#a2a8b9');

    // スプライトシートタイルをリセット
    cancelAnimationFrame(sheetRafId);
    tiles.innerHTML = '';
    filledTiles = 0;

    indexCache = new Array(frames).fill(null);
    imageCache = new Array(frames).fill(null);

    resize();
  }

  function resize() {
    const pixelRatio = window.devicePixelRatio || 1;
    const fit = Math.min(stage.clientWidth / displayWidth, stage.clientHeight / height, 8);
    const exact = Math.floor(fit * pixelRatio) / pixelRatio;
    // デバイスピクセルの整数倍を優先し、狭い画面では余白を抑えるため小数を許可
    const scale = exact >= fit * 0.86 ? exact : fit;
    canvas.style.width = width * scale + 'px';
    canvas.style.height = height * scale + 'px';
    if (!sheet.hidden) layoutSheet();
  }

  /** パレット番号配列 (Uint8Array) を取得・キャッシュします。 */
  function getFrameIndices(index) {
    if (!indexCache[index]) {
      indexCache[index] = generator.frame(index);
    }
    return indexCache[index];
  }

  /** パレット番号配列を現在のパレットで RGBA ImageData に変換します。 */
  function renderFrame(index) {
    if (imageCache[index]) return imageCache[index];
    const sprite = getFrameIndices(index);
    const image = context.createImageData(width, height);
    const pixels = image.data;

    for (let i = 0; i < sprite.length; i++) {
      const colorIndex = sprite[i];
      if (!colorIndex) continue;
      const rgb = activeRgbPalette[colorIndex] || 0;
      pixels[4 * i] = rgb >> 16;
      pixels[4 * i + 1] = (rgb >> 8) & 255;
      pixels[4 * i + 2] = rgb & 255;
      pixels[4 * i + 3] = 255;
    }

    imageCache[index] = image;
    return image;
  }

  function layoutSheet() {
    const columns = stage.clientWidth >= 900 ? 13 : stage.clientWidth >= 560 ? 8 : 4;
    const rows = Math.ceil(frames / columns);
    const fit = sheet.clientHeight * width / (height * rows);
    const cell = Math.floor(Math.min(sheet.clientWidth / columns, Math.max(74, fit)));
    tiles.style.setProperty('--columns', columns);
    tiles.style.width = cell * columns + 'px';
    if (tiles.childElementCount) markFrame();
  }

  function drawSheet() {
    // 入力応答を妨げないよう 1 フレームあたり 10ms 以内で少しずつ描画する
    const deadline = performance.now() + 10;
    while (filledTiles < frames) {
      const tile = tiles.children[filledTiles].firstElementChild;
      tile.getContext('2d').putImageData(renderFrame(filledTiles), 0, 0);
      filledTiles++;
      if (performance.now() >= deadline) {
        sheetRafId = requestAnimationFrame(drawSheet);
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
    if (!tile) return;
    tile.setAttribute('aria-current', 'true');
    tile.tabIndex = 0;
    if (tiles.contains(document.activeElement)) tile.focus({ preventScroll: true });
    tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function buildSheet() {
    for (let i = 0; i < frames; i++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.dataset.frame = String(i + 1).padStart(2, '0');
      button.setAttribute('aria-label', `${i + 1}コマ目を拡大`);
      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = width;
      tileCanvas.height = height;
      button.appendChild(tileCanvas);
      button.addEventListener('click', () => {
        closeSheet();
        show(i);
        gridBtn.focus({ preventScroll: true });
      });
      tiles.appendChild(button);
    }
  }

  function closeSheet() {
    cancelAnimationFrame(sheetRafId);
    gridBtn.setAttribute('aria-pressed', 'false');
    gridBtn.title = 'スプライトシート（S）';
    sheet.hidden = true;
    canvas.hidden = false;
  }

  function toggleSheet() {
    if (!sheet.hidden) {
      closeSheet();
      if (resumeAfterSheet) setPlaying(true);
      return;
    }
    resumeAfterSheet = playing;
    setPlaying(false);
    gridBtn.setAttribute('aria-pressed', 'true');
    gridBtn.title = '1コマ表示に戻る（S）';
    canvas.hidden = true;
    sheet.hidden = false;
    if (!tiles.childElementCount) buildSheet();
    layoutSheet();
    drawSheet();
  }

  function invalidateSheetTiles() {
    cancelAnimationFrame(sheetRafId);
    for (let i = 0; i < filledTiles && i < tiles.children.length; i++) {
      tiles.children[i].firstElementChild.getContext('2d').clearRect(0, 0, width, height);
    }
    filledTiles = 0;
    if (!sheet.hidden) {
      if (!tiles.childElementCount) buildSheet();
      layoutSheet();
      drawSheet();
    }
  }

  function show(index) {
    const previous = current;
    current = ((index % frames) + frames) % frames;
    context.putImageData(renderFrame(current), 0, 0);

    if (!sheet.hidden) {
      resumeAfterSheet = false;
      markFrame();
    }

    seek.value = current + 1;
    const from = Math.min(previous, current);
    const to = Math.max(previous, current);
    for (let k = from; k <= to; k++) {
      if (ticks[k]) {
        ticks[k].className = k === current ? 'here' : k < current ? 'done' : '';
      }
    }
    // 範囲外（例えば初期描画やタイプ切替直後）の目盛りも正しく同期
    for (let k = 0; k < ticks.length; k++) {
      const cls = k === current ? 'here' : k < current ? 'done' : '';
      if (ticks[k].className !== cls) ticks[k].className = cls;
    }

    counter.getContext('2d').clearRect(0, 0, 24, 14);
    printPixelText(counter, String(current + 1).padStart(2, '0'), 0, '#eeeff4');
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
    rafId = requestAnimationFrame(tick);
  }

  function setPlaying(value) {
    if (value && !sheet.hidden) closeSheet();
    playing = value;
    playBtn.classList.toggle('paused', !playing);
    const action = playing ? '一時停止' : '再生';
    playBtn.setAttribute('aria-label', action);
    playBtn.title = `${action}（Space）`;
    cancelAnimationFrame(rafId);
    fraction = 0;
    lastTime = null;
    if (playing) rafId = requestAnimationFrame(tick);
  }

  function step(direction) {
    setPlaying(false);
    show(current + direction);
  }

  // --- パラメータ・プリセット・パレット同期 ---

  function formatParamValue(spec, value) {
    const unit = spec.unit || '';
    if (spec.type === 'range' || spec.type === 'number') {
      const decimals = (String(spec.step || 1).split('.')[1] || '').length;
      const numStr = decimals > 0 ? Number(value).toFixed(decimals) : String(value);
      const prefix = spec.min < 0 && value > 0 ? '+' : '';
      return `${prefix}${numStr}${unit}`;
    }
    return String(value);
  }

  /** 現在のパラメータと一致するプリセット ID を探します（なければ null）。 */
  function detectMatchingPreset() {
    for (const preset of activeType.presets) {
      const resolved = Explosion.resolveParams(activeTypeId, { preset: preset.id });
      const matches = activeType.parameters.every((spec) => activeParams[spec.key] === resolved[spec.key]);
      if (matches) return preset.id;
    }
    return null;
  }

  function renderPalettePreview() {
    paletteBar.innerHTML = '';
    const visibleColors = activePalette.filter(Boolean);
    paletteCount.textContent = `${visibleColors.length}色`;

    // インデックス 1..N の色帯を表示（煙6色と炎9色の境目に区切り線を入れる）
    for (let i = 1; i < activePalette.length; i++) {
      const hex = activePalette[i];
      if (!hex) continue;
      const swatch = document.createElement('div');
      swatch.className = 'palette-swatch' + (i === 7 ? ' group-sep' : '');
      swatch.style.background = hex;
      swatch.title = `#${i}: ${hex}`;
      paletteBar.appendChild(swatch);
    }
  }

  function updatePresetHighlight() {
    activePresetId = detectMatchingPreset();
    const buttons = presetList.querySelectorAll('.preset-btn');
    buttons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.presetId === activePresetId));
    });
    if (activePresetId) {
      const preset = Explosion.getPreset(activeTypeId, activePresetId);
      presetStatus.textContent = preset ? preset.name : '';
    } else {
      presetStatus.textContent = 'カスタム';
    }
  }

  function syncParamInputs() {
    for (const spec of activeType.parameters) {
      const control = paramControls.get(spec.key);
      if (!control) continue;
      const value = activeParams[spec.key];
      control.input.value = String(value);
      control.output.textContent = formatParamValue(spec, value);
    }
  }

  function updateSeedDisplay() {
    seedDisplay.textContent = `SEED ${activeSeed}`;
  }

  /**
   * パレットのみを更新します（流体・雲の再計算なしで即座に色が変わります）。
   */
  function applyPaletteOnly() {
    activePalette = Explosion.resolvePalette(activeTypeId, { params: activeParams });
    activeRgbPalette = paletteToRgbInts(activePalette);
    imageCache.fill(null);
    renderPalettePreview();
    updatePresetHighlight();
    show(current);
    invalidateSheetTiles();
  }

  /**
   * 現在のシード・パラメータでジェネレーターを再生成して表示を更新します。
   */
  function rebuildSimulation({ restartIfPlaying = false } = {}) {
    activePalette = Explosion.resolvePalette(activeTypeId, { params: activeParams });
    activeRgbPalette = paletteToRgbInts(activePalette);
    generator = Explosion.createByType(activeTypeId, { seed: activeSeed, params: activeParams });
    indexCache.fill(null);
    imageCache.fill(null);

    renderPalettePreview();
    updatePresetHighlight();
    updateSeedDisplay();

    // 停止中なら現在コマを保って比較できるようにする（最終の空白コマ付近なら代表コマへ）
    const targetFrame = restartIfPlaying && playing
      ? 0
      : (!playing && current >= frames - 3 ? previewFrame : current);
    show(targetFrame);
    if (restartIfPlaying) setPlaying(playing);
    invalidateSheetTiles();
  }

  function reroll() {
    activeSeed = Math.floor(Math.random() * 0x100000000);
    rebuildSimulation({ restartIfPlaying: true });
  }

  function applyPreset(presetId) {
    const prevParams = activeParams;
    activeParams = Explosion.resolveParams(activeTypeId, { preset: presetId });
    syncParamInputs();

    // 形状系パラメータが変わっていないならパレット再描画のみで済ませる
    const simChanged = activeType.parameters.some(
      (spec) => spec.affects !== 'palette' && prevParams[spec.key] !== activeParams[spec.key]
    );
    if (simChanged) {
      rebuildSimulation({ restartIfPlaying: false });
    } else {
      applyPaletteOnly();
    }
  }

  /**
   * 爆発タイプの UI（説明・プリセット・パラメータ群）を構築します。
   */
  function buildTypeUI() {
    typeMeta.textContent = `${activeType.canvas.width}×${activeType.canvas.height} / ${activeType.frames}コマ`;
    typeDescription.textContent = activeType.description || '';

    // プリセットボタン生成（各プリセットの煙・炎・ハイライトの3色ドット付き）
    presetList.innerHTML = '';
    for (const preset of activeType.presets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.dataset.presetId = preset.id;
      btn.title = preset.description || preset.name;
      btn.setAttribute('aria-pressed', 'false');

      const previewPal = Explosion.resolvePalette(activeTypeId, { preset: preset.id });
      const sampleColors = [
        previewPal[3] || previewPal[1] || '#555',
        previewPal[10] || previewPal[7] || '#e88830',
        previewPal[13] || previewPal[previewPal.length - 1] || '#f8f880',
      ];

      const dots = document.createElement('span');
      dots.className = 'preset-dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const hex of sampleColors) {
        const dot = document.createElement('i');
        dot.style.background = hex;
        dots.appendChild(dot);
      }

      const name = document.createElement('span');
      name.className = 'preset-name';
      name.textContent = preset.name;

      btn.appendChild(dots);
      btn.appendChild(name);
      btn.addEventListener('click', () => applyPreset(preset.id));
      presetList.appendChild(btn);
    }

    // パラメータグループをスキーマから自動生成
    paramGroups.innerHTML = '';
    paramControls.clear();
    const grouped = new Map();
    for (const spec of activeType.parameters) {
      const groupKey = spec.group || 'other';
      if (!grouped.has(groupKey)) grouped.set(groupKey, []);
      grouped.get(groupKey).push(spec);
    }

    for (const [groupKey, specs] of grouped.entries()) {
      const section = document.createElement('section');
      section.className = 'panel-section';

      const head = document.createElement('div');
      head.className = 'section-head';
      const label = document.createElement('span');
      label.className = 'section-label';
      label.textContent = GROUP_LABELS[groupKey] || groupKey;
      head.appendChild(label);
      section.appendChild(head);

      const list = document.createElement('div');
      list.className = 'param-list';

      for (const spec of specs) {
        const row = document.createElement('div');
        row.className = 'param-row';

        const rowHead = document.createElement('div');
        rowHead.className = 'param-row-head';

        const inputId = `param-${spec.key}`;
        const paramLabel = document.createElement('label');
        paramLabel.className = 'param-label';
        paramLabel.htmlFor = inputId;
        paramLabel.textContent = spec.label;

        const output = document.createElement('span');
        output.className = 'param-value';
        output.textContent = formatParamValue(spec, activeParams[spec.key]);

        rowHead.appendChild(paramLabel);
        rowHead.appendChild(output);
        row.appendChild(rowHead);

        const input = document.createElement('input');
        input.id = inputId;
        input.className = 'param-slider';
        input.type = 'range';
        input.min = String(spec.min);
        input.max = String(spec.max);
        input.step = String(spec.step || 1);
        input.value = String(activeParams[spec.key]);

        input.addEventListener('input', () => {
          const nextValue = Number(input.value);
          activeParams = Explosion.normalizeParams(activeTypeId, {
            ...activeParams,
            [spec.key]: nextValue,
          });
          output.textContent = formatParamValue(spec, activeParams[spec.key]);

          if (spec.affects === 'palette') {
            applyPaletteOnly();
          } else {
            rebuildSimulation({ restartIfPlaying: false });
          }
        });

        row.appendChild(input);
        list.appendChild(row);
        paramControls.set(spec.key, { input, output, spec });
      }

      section.appendChild(list);
      paramGroups.appendChild(section);
    }

    renderPalettePreview();
    updatePresetHighlight();
    updateSeedDisplay();
  }

  function populateTypeSelect() {
    typeSelect.innerHTML = '';
    for (const def of Explosion.listTypes()) {
      const option = document.createElement('option');
      option.value = def.id;
      option.textContent = def.name;
      typeSelect.appendChild(option);
    }
    typeSelect.value = activeTypeId;
  }

  function switchType(nextTypeId) {
    activeTypeId = nextTypeId;
    activeType = Explosion.getType(activeTypeId);
    activePresetId = activeType.presets[0] ? activeType.presets[0].id : null;
    activeSeed = activeType.defaultSeed;
    activeParams = Explosion.resolveParams(activeTypeId, { preset: activePresetId });

    applyTypeLayout();
    buildTypeUI();
    rebuildSimulation({ restartIfPlaying: true });
  }

  // カスタマイズパネルの開閉
  function setPanelOpen(open) {
    panel.hidden = !open;
    customizeBtn.setAttribute('aria-pressed', String(open));
    customizeBtn.title = open ? '設定パネルを閉じる（C）' : '爆発設定パネル（C）';
    // サイドパネル開閉でステージ幅が変わるため再レイアウト
    requestAnimationFrame(resize);
  }

  // イベント配線
  new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);

  updateSpeedGlyph();
  speed.addEventListener('change', updateSpeedGlyph);
  gridBtn.addEventListener('click', toggleSheet);
  playBtn.addEventListener('click', () => setPlaying(!playing));
  byId('prev').addEventListener('click', () => step(-1));
  byId('next').addEventListener('click', () => step(1));
  byId('roll').addEventListener('click', reroll);
  customizeBtn.addEventListener('click', () => setPanelOpen(panel.hidden));
  panelCloseBtn.addEventListener('click', () => setPanelOpen(false));
  typeSelect.addEventListener('change', () => switchType(typeSelect.value));
  resetParamsBtn.addEventListener('click', () => {
    const defaultPreset = activeType.presets[0];
    if (defaultPreset) {
      applyPreset(defaultPreset.id);
    } else {
      activeParams = Explosion.getDefaultParams(activeTypeId);
      syncParamInputs();
      rebuildSimulation({ restartIfPlaying: false });
    }
  });

  seek.addEventListener('pointerdown', () => setPlaying(false));
  seek.addEventListener('input', () => {
    setPlaying(false);
    show(Number(seek.value) - 1);
  });
  stage.addEventListener('click', (event) => {
    if (event.target !== stage) return;
    show(0);
    setPlaying(true);
  });
  document.addEventListener('visibilitychange', () => { lastTime = null; });
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = event.target && event.target.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' && event.target !== seek) return;

    switch (event.code) {
      case 'Space':
        if (tiles.contains(event.target) || panel.contains(event.target)) return;
        if (!event.repeat) setPlaying(!playing);
        break;
      case 'KeyS':
        if (!event.repeat) toggleSheet();
        break;
      case 'KeyC':
        if (!event.repeat) setPanelOpen(panel.hidden);
        break;
      case 'ArrowLeft':
        step(-1);
        break;
      case 'ArrowRight':
        step(1);
        break;
      case 'KeyR':
        if (!event.repeat) reroll();
        break;
      default:
        return;
    }
    event.preventDefault();
  });

  // 初期化
  populateTypeSelect();
  applyTypeLayout();
  buildTypeUI();
  // デスクトップの広い画面では設定パネルを最初から表示しておく
  setPanelOpen(window.innerWidth >= 960);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  show(reducedMotion ? previewFrame : 0);
  setPlaying(!reducedMotion);
})();
