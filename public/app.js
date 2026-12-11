'use strict';

const ICONS = {
  play: '<path d="m9 5 11 7-11 7Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  replay: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  repeat: '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>',
  volume: '<path d="M11 4 6 8H3v8h3l5 4Zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  muted: '<path d="M11 4 6 8H3v8h3l5 4Zm5 5 6 6m0-6-6 6"/>',
  captions: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M10 9H8a3 3 0 0 0 0 6h2m8-6h-2a3 3 0 0 0 0 6h2"/>',
  settings: '<path d="m9 3-.8 2.4-2.4.4-1.6 2.8 1.4 1.9-.9 2.3 1.6 2.8 2.4.1L10 18h3l1.2-2.3 2.4-.1 1.6-2.8-.9-2.3 1.4-1.9-1.6-2.8-2.4-.4L14 3Z"/><circle cx="11.5" cy="10.5" r="2.5"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="3"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
  fullscreen: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  camera: '<path d="m8 5 2-2h4l2 2h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><circle cx="12" cy="12" r="4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M21 13a9 9 0 0 1-10-10A9 9 0 1 0 21 13Z"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 3v18M17 3v18M3 8h4m-4 8h4M17 8h4m-4 8h4"/>',
  alert: '<path d="m12 3 10 18H2Z M12 9v4m0 4h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
};
const $ = id => document.getElementById(id);
const video = $('video');
video.preload = 'auto';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const setIcon = (el, name) => { el.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.film}</svg>`; };
document.querySelectorAll('[data-icon]').forEach(el => setIcon(el, el.dataset.icon));

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem('stream.' + key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem('stream.' + key, JSON.stringify(value)); } catch {}
}

const QUALITY_OPTIONS = [['auto', 'Auto'], ['original', 'Original'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p']];
const ABR_LADDER = ['360', '480', '720', '1080'];
const ABR_NOMINAL_BPS = { '360': 900_000, '480': 1_650_000, '720': 3_200_000, '1080': 5_800_000 };
let ABR_SEG_LEN = 2;
const ABR_TARGET_BUFFER = 20;
const ABR_HIGH_BUFFER = 14;
const ABR_LOW_BUFFER = 8;
const ABR_PANIC_BUFFER = 4;
const MSE_SUPPORTED = typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function' &&
  MediaSource.isTypeSupported('video/mp4; codecs="avc1.4d401f, mp4a.40.2"');
const DEFAULTS = { volume: .8, speed: 1, quality: 'auto', loop: false, ambient: !reducedMotion.matches, glass: true, theme: 'dark', brightness: 1, contrast: 1, fit: 'contain' };
let prefs = { ...DEFAULTS, ...load('prefs', {}) };
if (!QUALITY_OPTIONS.some(([v]) => v === String(prefs.quality))) prefs.quality = 'auto';
let recent = Array.isArray(load('recent', [])) ? load('recent', []) : [];
let current = null;
let base = 0;
let pendingSeek = null;
let toastTimer = null;
let resolving = false;
let subtitleText = '';
let subtitleLabel = '';
let subtitleUrl = null;

function time(seconds) {
  seconds = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' : '') + String(Math.floor(seconds / 60) % 60).padStart(hours ? 2 : 1, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
function toast(message) {
  $('toastText').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}
let apiBase = '';
async function api(url, options = {}) {
  const target = /^https?:\/\//i.test(url) ? url : (apiBase + url);
  const response = await fetch(target, { ...options, cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && result.loginRequired) location.assign('/');
    throw new Error(result.error || 'Request failed.');
  }
  return result;
}
function fillRange(input) {
  const fraction = (Number(input.value) - Number(input.min || 0)) / (Number(input.max || 100) - Number(input.min || 0));
  input.style.setProperty('--fill', Math.max(0, Math.min(100, fraction * 100)) + '%');
}

const dropdowns = [];
function dropdown(id, label, options, initial, onChange) {
  const root = $(id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dropdown-trigger';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  const valueText = document.createElement('span');
  const chevron = document.createElement('span');
  setIcon(chevron, 'chevron');
  button.append(valueText, chevron.firstChild);
  const menu = document.createElement('div');
  menu.className = 'dropdown-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  let value = String(initial);
  const buttons = options.map(([optionValue, text]) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'dropdown-option';
    option.setAttribute('role', 'option');
    option.dataset.value = String(optionValue);
    const labelSpan = document.createElement('span');
    labelSpan.textContent = text;
    const check = document.createElement('span');
    setIcon(check, 'check');
    option.append(labelSpan, check.firstChild);
    option.onclick = () => { set(optionValue); close(true); onChange(String(optionValue)); };
    menu.append(option);
    return option;
  });
  function set(next) {
    const choice = options.find(o => String(o[0]) === String(next)) || options[0];
    value = String(choice[0]);
    valueText.textContent = choice[1];
    buttons.forEach(option => {
      const selected = option.dataset.value === value;
      option.setAttribute('aria-selected', String(selected));
      option.lastChild.style.visibility = selected ? 'visible' : 'hidden';
    });
  }
  function setDisplay(text) {
    valueText.textContent = text;
    button.setAttribute('aria-label', label + ': ' + text);
  }
  function close(focus = false) { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (focus) button.focus(); }
  function open() { dropdowns.forEach(d => d.close()); menu.hidden = false; button.setAttribute('aria-expanded', 'true'); }
  button.onclick = () => menu.hidden ? open() : close();
  root.append(button, menu);
  const control = { root, button, menu, set, setDisplay, close, get value() { return value; } };
  dropdowns.push(control);
  set(value);
  return control;
}
document.addEventListener('pointerdown', event => dropdowns.forEach(c => { if (!c.root.contains(event.target)) c.close(); }));

const speedControl = dropdown('speedDropdown', 'Playback speed', [.5, .75, 1, 1.25, 1.5, 1.75, 2].map(n => [n, n + '×']), prefs.speed, value => {
  video.playbackRate = Number(value); prefs.speed = Number(value); save('prefs', prefs);
});
const fitControl = dropdown('fitDropdown', 'Fit video', [['contain', 'Fit to screen'], ['cover', 'Fill screen']], prefs.fit, value => {
  prefs.fit = value; video.style.objectFit = value; save('prefs', prefs);
});
let qualityControl;
let qualitySettingControl;
function abrLadderForCurrent() {
  const w = Number(current?.width) || 0;
  const h = Number(current?.height) || 0;
  const effective = w > 0 && h > 0 ? Math.min(w, h) : (h || video.videoHeight || 0);
  if (effective > 0 && effective <= 360) return ['360'];
  if (effective > 0 && effective <= 480) return ['360', '480'];
  if (effective > 0 && effective <= 720) return ['360', '480', '720'];
  return ABR_LADDER;
}
function clampToAbrLadder(q) {
  const ladder = abrLadderForCurrent();
  if (ladder.includes(q)) return q;
  if (q === 'original') return ladder[ladder.length - 1];
  const n = Number(q) || 720;
  return ladder.filter(item => Number(item) <= n).pop() || ladder[0];
}
function pickInitialAutoQuality() {
  const conn = navigator.connection;
  const isLan = !['localhost', '127.0.0.1'].includes(location.hostname);
  if (conn) {
    if (conn.saveData) return clampToAbrLadder(conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g' ? '360' : '480');
    if (conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g') return clampToAbrLadder('360');
    if (conn.effectiveType === '3g' || (conn.downlink > 0 && conn.downlink < 2.5)) return clampToAbrLadder('480');
    if (isLan && conn.downlink > 0 && conn.downlink < 6) return clampToAbrLadder('720');
  }
  if (MSE_SUPPORTED) return clampToAbrLadder(isLan ? '720' : '1080');
  return 'original';
}
let autoQuality = pickInitialAutoQuality();
let autoCeiling = 'original';
let autoLastSwitch = 0;
let autoLastStepUpAt = 0;
let autoPlayingSince = 0;
let autoStallTimer = null;
let autoStallConfirmTimer = null;
let autoStallTimes = [];
let autoPlaybackStarted = false;
let abrState = null;
let abrForceFallback = false;
function bufferedAhead() {
  const t = video.currentTime || 0;
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= t + 0.5 && video.buffered.end(i) > t) return video.buffered.end(i) - t;
  }
  return 0;
}
function bufferedRangeAt(t) {
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= t + 0.05 && video.buffered.end(i) > t) {
      return [video.buffered.start(i), video.buffered.end(i)];
    }
  }
  return null;
}
let staticMode = false;
let localBlobUrl = '';
const DIRECT_BROWSER_MEDIA_RE = /\.(mp4|m4v|webm|ogv|mov)(\?.*|#.*)?$/i;
function activeQuality() {
  if (staticMode || current?.directSrc) return 'original';
  if (prefs.quality !== 'auto') return prefs.quality;
  return isAbrMode() ? clampToAbrLadder(autoQuality) : autoQuality;
}
function isAbrMode() {
  if (staticMode || !current || current.directSrc || current.isLive || !MSE_SUPPORTED || abrForceFallback) return false;
  const q = prefs.quality === 'auto' ? clampToAbrLadder(autoQuality) : prefs.quality;
  return ABR_LADDER.includes(q);
}
function updateNowLabel() {
  if (!current) return;
  const q = activeQuality();
  $('nowLabel').textContent = current.isLive
    ? 'ONLINE · LIVE'
    : (prefs.quality === 'auto'
      ? (isAbrMode() ? `ONLINE · ABR · ${q}p` : 'ONLINE · AUTO · ' + (q === 'original' ? 'ORIGINAL' : 'UP TO ' + q + 'p'))
      : (isAbrMode() ? `ONLINE · ABR · ${q}p` : (q === 'original' ? 'ONLINE · ORIGINAL' : 'ONLINE · UP TO ' + q + 'p')));
}
function syncQualityLabels() {
  const q = activeQuality();
  const qText = q === 'original' ? 'Original' : q + 'p';
  qualityControl?.set(prefs.quality);
  qualitySettingControl?.set(prefs.quality);
  if (prefs.quality === 'auto') {
    qualityControl?.setDisplay('Auto (' + qText + ')');
    qualitySettingControl?.setDisplay('Auto (' + qText + ')');
  }
  updateNowLabel();
}
function resetAutoAdaptation() {
  autoQuality = pickInitialAutoQuality();
  autoCeiling = 'original';
  autoLastSwitch = 0;
  autoLastStepUpAt = 0;
  autoPlayingSince = 0;
  autoStallTimes = [];
  autoPlaybackStarted = false;
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
}
function stepQualityDown(from) {
  if (isAbrMode()) {
    const ladder = abrLadderForCurrent();
    const idx = ladder.indexOf(clampToAbrLadder(from));
    return idx > 0 ? ladder[idx - 1] : null;
  }
  const h = current?.height || video.videoHeight || 0;
  if (from === 'original') {
    if (h > 1080) return '1080';
    if (h > 720 || h === 0) return '720';
    if (h > 480) return '480';
    return '360';
  }
  const ladder = ['1080', '720', '480', '360'];
  const idx = ladder.indexOf(from);
  return idx >= 0 && idx < ladder.length - 1 ? ladder[idx + 1] : null;
}
function stepQualityUp(from) {
  if (isAbrMode()) {
    const ladder = abrLadderForCurrent();
    const cur = clampToAbrLadder(from);
    const idx = ladder.indexOf(cur);
    if (idx < 0 || idx >= ladder.length - 1) return null;
    const candidate = ladder[idx + 1];
    if (autoCeiling !== 'original' && ladder.includes(autoCeiling) && ladder.indexOf(candidate) > ladder.indexOf(autoCeiling)) return null;
    return candidate;
  }
  const order = ['360', '480', '720', '1080', 'original'];
  const ceilIdx = order.indexOf(autoCeiling);
  const idx = order.indexOf(from);
  if (idx < 0 || idx >= order.length - 1) return null;
  let candidate = order[idx + 1];
  const h = current?.height || video.videoHeight || 0;
  if (candidate === '1080' && h > 0 && h <= 720) candidate = 'original';
  if (ceilIdx >= 0 && order.indexOf(candidate) > ceilIdx) return null;
  return candidate;
}
function evaluateAbrDecision(state, q, bytes, elapsedMs) {
  const durSec = Math.max(0.05, elapsedMs / 1000);
  const sampleC = Math.min(60_000_000, (bytes * 8) / durSec);
  state.ewmaC = state.ewmaC ? (state.ewmaC * 0.65 + sampleC * 0.35) : sampleC;
  const sampleR = (bytes * 8) / ABR_SEG_LEN;
  state.measuredR[q] = state.measuredR[q] ? (state.measuredR[q] * 0.6 + sampleR * 0.4) : sampleR;
  if (prefs.quality !== 'auto') return null;

  const ladder = abrLadderForCurrent();
  const cur = clampToAbrLadder(autoQuality);
  const C = state.ewmaC;
  const R = state.measuredR[cur] || ABR_NOMINAL_BPS[cur] || 2_500_000;
  const B = bufferedAhead();
  const dBdt = (C / Math.max(100_000, R)) - 1;
  const now = Date.now();
  const warm = state.lastAppendedSeg >= 2;

  if (((warm && B < ABR_PANIC_BUFFER) || (B < ABR_LOW_BUFFER && dBdt < 0.08)) && now - state.lastSwitchAt >= 4000) {
    const curIdx = ladder.indexOf(cur);
    let chosen = null;
    for (let i = curIdx - 1; i >= 0; i--) {
      const cand = ladder[i];
      const estR = state.measuredR[cand] || ABR_NOMINAL_BPS[cand] || 1_000_000;
      if (estR <= C * 0.85) { chosen = cand; break; }
    }
    if (!chosen && curIdx > 0) chosen = ladder[curIdx - 1];
    if (chosen && chosen !== cur) {
      if (state.lastStepUpAt && now - state.lastStepUpAt < 25000) autoCeiling = chosen;
      state.lastSwitchAt = now;
      autoQuality = chosen;
      syncQualityLabels();
      toast('ABR: ' + chosen + 'p');
      return chosen;
    }
  } else if (B >= ABR_HIGH_BUFFER && dBdt >= 0.35 && now - state.lastSwitchAt >= 12000) {
    const up = stepQualityUp(cur);
    if (up) {
      const upR = state.measuredR[up] || ABR_NOMINAL_BPS[up] || 4_000_000;
      if (C >= upR * 1.3) {
        state.lastSwitchAt = now;
        state.lastStepUpAt = now;
        autoQuality = up;
        syncQualityLabels();
        toast('ABR: ' + up + 'p');
        return up;
      }
    }
  }
  return null;
}
function applyAutoQuality(next, reason, isStepDown) {
  if (prefs.quality !== 'auto' || !current || !next || next === autoQuality) return false;
  const now = Date.now();
  if (reason !== 'error' && now - autoLastSwitch < 30000) return false;
  if (isStepDown && autoLastStepUpAt && now - autoLastStepUpAt < 25000) autoCeiling = next;
  autoQuality = next;
  autoLastSwitch = now;
  autoPlayingSince = 0;
  autoStallTimes = [];
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
  if (abrState && isAbrMode()) {
    syncQualityLabels();
    switchAbrQualitySeamless();
    toast('ABR: ' + next + 'p');
    return true;
  }
  const at = current.isLive ? 0 : position();
  const resume = !video.paused || reason === 'error';
  autoPlaybackStarted = false;
  syncQualityLabels();
  source(at, resume);
  toast('Auto quality: ' + (next === 'original' ? 'Original' : next + 'p'));
  return true;
}
function setQuality(next, reload = true) {
  const valid = QUALITY_OPTIONS.some(([v]) => v === String(next)) ? String(next) : 'auto';
  const at = current ? (current.isLive ? 0 : position()) : 0;
  const wasPlaying = !video.paused && !video.ended;
  const prevActive = activeQuality();
  const prevAbr = isAbrMode();
  prefs.quality = valid;
  save('prefs', prefs);
  if (valid === 'auto') resetAutoAdaptation();
  const nextAbr = isAbrMode();
  const nextActive = activeQuality();
  const changed = prevActive !== nextActive || prevAbr !== nextAbr;
  syncQualityLabels();
  if (reload && changed && current) {
    if (prevAbr && nextAbr && abrState) {
      switchAbrQualitySeamless();
      const label = nextActive === 'original' ? 'Original' : nextActive + 'p';
      toast(valid === 'auto' ? 'ABR: Auto (' + label + ')' : 'Quality: ' + label + ' (seamless)');
    } else {
      source(at, wasPlaying);
      syncSeekInput();
      const label = nextActive === 'original' ? 'Original' : nextActive + 'p';
      toast(valid === 'auto' ? 'Quality: Auto (' + label + ')' : 'Quality: ' + label);
    }
  }
}
qualityControl = dropdown('qualityDropdown', 'Video quality', QUALITY_OPTIONS, prefs.quality, value => setQuality(value));
qualitySettingControl = dropdown('qualitySettingDropdown', 'Video quality', QUALITY_OPTIONS, prefs.quality, value => setQuality(value));
navigator.connection?.addEventListener?.('change', () => {
  if (prefs.quality !== 'auto' || !current) return;
  const target = pickInitialAutoQuality();
  const order = ['360', '480', '720', '1080', 'original'];
  if (order.indexOf(target) < order.indexOf(autoQuality)) applyAutoQuality(target, 'network', true);
});

const isServerStream = () => !isAbrMode() && (!current?.directPlayable || activeQuality() !== 'original');
const duration = () => {
  if (!current || current.isLive) return 0;
  const mediaDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  return (isServerStream() || isAbrMode()) ? (current.duration || mediaDur) : (mediaDur || current.duration || 0);
};
const position = () => pendingSeek !== null ? pendingSeek : (video.currentTime || 0) + base;

function teardownAbr() {
  if (!abrState) return;
  abrState.aborted = true;
  abrState.abortCtrl?.abort();
  if (abrState.objectUrl) {
    try { URL.revokeObjectURL(abrState.objectUrl); } catch {}
  }
  abrState = null;
}

function enqueueSbOp(state, fn) {
  state.queue = state.queue.then(async () => {
    if (state.aborted || !state.mediaSource || state.mediaSource.readyState !== 'open') return;
    await fn();
  });
  return state.queue;
}

function waitSourceBufferUpdate(sb) {
  if (!sb.updating) return Promise.resolve();
  return new Promise(resolve => sb.addEventListener('updateend', resolve, { once: true }));
}

async function appendAbrSegment(state, res, bytes, q) {
  const mime = res.headers.get('X-ABR-Mime') || 'video/mp4; codecs="avc1.4d401f, mp4a.40.2"';
  const producerStart = Number(res.headers.get('X-ABR-Producer-Start') || 0);
  const segIndex = Number(res.headers.get('X-ABR-Segment') || 0);
  const isEof = res.headers.get('X-ABR-EOF') === '1';

  await enqueueSbOp(state, async () => {
    if (!state.sb) {
      if (!MediaSource.isTypeSupported(mime)) throw new Error('Unsupported MSE codec: ' + mime);
      state.sb = state.mediaSource.addSourceBuffer(mime);
      state.sb.mode = 'segments';
    }
    const sb = state.sb;
    await waitSourceBufferUpdate(sb);

    // Trim far-behind buffer to keep MSE quota healthy.
    if (video.currentTime > 36 && video.buffered.length) {
      const clearTo = Math.floor(video.currentTime - 24);
      if (clearTo > video.buffered.start(0) + 2) {
        try {
          sb.remove(0, clearTo);
          await waitSourceBufferUpdate(sb);
        } catch {}
      }
    }

    if (state.lastProducerStart !== producerStart || state.lastProducerQuality !== q) {
      try { sb.timestampOffset = producerStart; } catch {}
      state.lastProducerStart = producerStart;
      state.lastProducerQuality = q;
    }

    try {
      sb.appendBuffer(bytes);
      await waitSourceBufferUpdate(sb);
    } catch (err) {
      if (err.name === 'QuotaExceededError' && video.currentTime > 12) {
        try {
          sb.remove(0, Math.max(0, video.currentTime - 10));
          await waitSourceBufferUpdate(sb);
          sb.appendBuffer(bytes);
          await waitSourceBufferUpdate(sb);
        } catch (retryErr) { throw retryErr; }
      } else {
        throw err;
      }
    }

    if (state.pendingSeekTarget !== null) {
      const target = state.pendingSeekTarget;
      if (Math.abs((video.currentTime || 0) - target) > 0.25) {
        try { video.currentTime = target; } catch {}
      }
      state.pendingSeekTarget = null;
      pendingSeek = null;
    } else if (pendingSeek !== null) {
      pendingSeek = null;
    }

    if (isEof) {
      state.eof = true;
      if (state.mediaSource.readyState === 'open' && !sb.updating) {
        try { state.mediaSource.endOfStream(); } catch {}
      }
    }
    state.lastAppendedSeg = segIndex;
    updateBuffered();
  });
}

async function pumpAbr(state) {
  if (!state || state.aborted || state.pumping || state.eof || !current || state !== abrState) return;
  if (!state.mediaSource || state.mediaSource.readyState !== 'open') return;
  state.pumping = true;
  const epoch = state.epoch;
  try {
    while (!state.aborted && state === abrState && state.epoch === epoch && !state.eof) {
      const cursorSec = state.nextSeg * ABR_SEG_LEN;
      const aheadFromPlay = bufferedAhead();
      const targetCursor = Math.max(video.currentTime || 0, state.pendingSeekTarget ?? 0);
      if (cursorSec - targetCursor >= ABR_TARGET_BUFFER && aheadFromPlay >= ABR_TARGET_BUFFER - 1) break;
      if (current.duration > 0 && cursorSec >= current.duration + 0.5) {
        state.eof = true;
        await enqueueSbOp(state, async () => {
          if (state.mediaSource.readyState === 'open' && (!state.sb || !state.sb.updating)) {
            try { state.mediaSource.endOfStream(); } catch {}
          }
        });
        break;
      }

      const q = activeQuality();
      const needInit = !state.sb || state.lastProducerQuality !== q || state.needInitNext;
      const ctrl = new AbortController();
      state.abortCtrl = ctrl;
      const startedAt = performance.now();
      const res = await fetch(
        `${apiBase}/api/abr/${current.id}/segment?sid=${encodeURIComponent(state.sid)}&seg=${state.nextSeg}&q=${encodeURIComponent(q)}&init=${needInit ? '1' : '0'}`,
        { cache: 'no-store', signal: ctrl.signal }
      );
      if (state.aborted || state !== abrState || state.epoch !== epoch) break;
      if (res.status === 401) { location.assign('/'); return; }
      if (res.status === 204) {
        state.eof = true;
        await enqueueSbOp(state, async () => {
          if (state.mediaSource.readyState === 'open' && (!state.sb || !state.sb.updating)) {
            try { state.mediaSource.endOfStream(); } catch {}
          }
        });
        break;
      }
      if (!res.ok) {
        let msg = 'Unable to stream ABR segment.';
        try { const errJson = await res.json(); msg = errJson.error || msg; } catch {}
        throw new Error(msg);
      }

      const buf = await res.arrayBuffer();
      const elapsedMs = performance.now() - startedAt;
      if (state.aborted || state !== abrState || state.epoch !== epoch) break;
      state.needInitNext = false;

      await appendAbrSegment(state, res, buf, q);
      if (state.aborted || state !== abrState || state.epoch !== epoch) break;

      state.nextSeg++;
      $('busy').hidden = true;
      evaluateAbrDecision(state, q, buf.byteLength, elapsedMs);
    }
  } catch (error) {
    if (error.name === 'AbortError' || state.aborted || state !== abrState || state.epoch !== epoch) return;
    const at = position();
    const resume = !video.paused;
    abrForceFallback = true;
    teardownAbr();
    source(at, resume);
  } finally {
    if (state === abrState) state.pumping = false;
  }
}

function switchAbrQualitySeamless() {
  const state = abrState;
  if (!state || state.aborted) return;
  const nowPos = position();
  const range = bufferedRangeAt(nowPos);
  const nextBoundary = (Math.floor(nowPos / ABR_SEG_LEN) + 1) * ABR_SEG_LEN;
  let targetSeg;
  let needSeek = false;
  if (range && range[1] >= nextBoundary) {
    const safeEndSeg = Math.floor(range[1] / ABR_SEG_LEN);
    targetSeg = Math.min(Math.ceil((nowPos + 2) / ABR_SEG_LEN), safeEndSeg);
  } else {
    targetSeg = Math.max(0, Math.floor(nowPos / ABR_SEG_LEN));
    needSeek = true;
  }
  const cutoff = targetSeg * ABR_SEG_LEN;
  state.epoch++;
  state.abortCtrl?.abort();
  state.pumping = false;
  state.eof = false;
  state.needInitNext = true;
  state.nextSeg = targetSeg;
  state.lastProducerQuality = null;
  if (needSeek) {
    state.pendingSeekTarget = nowPos;
    pendingSeek = nowPos;
  }
  enqueueSbOp(state, async () => {
    if (!state.sb) return;
    await waitSourceBufferUpdate(state.sb);
    try {
      state.sb.remove(cutoff, Infinity);
      await waitSourceBufferUpdate(state.sb);
    } catch {}
    lastBufferedKey = '';
    updateBuffered();
  }).then(() => {
    if (!state.aborted && state === abrState) pumpAbr(state);
  });
}

function startAbrPlayback(at = 0, autoplay = true) {
  teardownAbr();
  clearBusy();
  clearBufferedBar();
  base = 0;
  pendingAutoplay = false;
  pendingSeek = at > 0 ? at : null;
  $('busy').hidden = false;
  $('busyText').textContent = 'Buffering adaptive stream…';
  $('replayOverlay').hidden = true;
  $('playerError').hidden = true;
  syncQualityLabels();
  syncSeekInput();

  const ms = new MediaSource();
  const objectUrl = URL.createObjectURL(ms);
  const state = {
    sid: Math.random().toString(36).slice(2, 10),
    mediaSource: ms,
    objectUrl,
    sb: null,
    epoch: 0,
    nextSeg: Math.max(0, Math.floor(at / ABR_SEG_LEN)),
    lastProducerStart: null,
    lastProducerQuality: null,
    lastAppendedSeg: -1,
    pendingSeekTarget: at > 0 ? at : null,
    needInitNext: true,
    pumping: false,
    eof: false,
    aborted: false,
    abortCtrl: null,
    queue: Promise.resolve(),
    ewmaC: 0,
    measuredR: {},
    lastSwitchAt: 0,
    lastStepUpAt: 0,
  };
  abrState = state;

  ms.addEventListener('sourceopen', () => {
    if (state.aborted || state !== abrState) return;
    if (current?.duration > 0) {
      try { ms.duration = current.duration; } catch {}
    }
    pumpAbr(state);
  }, { once: true });

  video.src = objectUrl;
  attachSubs();
  video.playbackRate = Number(speedControl.value);
  if (autoplay) video.play().catch(error => {
    if (!['AbortError', 'NotSupportedError'].includes(error.name)) { $('busy').hidden = true; toast('Press play to start playback.'); }
  });
}

function safeMediaUrl(raw) {
  if (!raw) return '';
  try {
    const parsed = new URL(String(raw), location.href);
    return ['http:', 'https:', 'blob:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

function source(at = 0, autoplay = true) {
  if (!current) return;
  at = Math.max(0, Math.round((Number(at) || 0) * 10) / 10);
  const totalDur = duration();
  if (totalDur && at >= totalDur - .05) at = 0;
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
  autoPlaybackStarted = false;
  video.pause();
  if (isAbrMode()) return startAbrPlayback(at, autoplay);

  teardownAbr();
  clearBusy();
  clearBufferedBar();
  const q = activeQuality();
  const streamMode = !current.directSrc && isServerStream();
  pendingSeek = at;
  pendingAutoplay = !streamMode && at > 0 ? !!autoplay : false;
  base = streamMode ? at : 0;
  $('busy').hidden = false;
  $('busyText').textContent = streamMode ? 'Buffering stream…' : 'Loading video…';
  $('replayOverlay').hidden = true;
  $('playerError').hidden = true;
  syncQualityLabels();
  syncSeekInput();
  video.crossOrigin = (!current.directSrc && apiBase) ? 'anonymous' : null;
  const resolvedSrc = current.directSrc
    ? safeMediaUrl(current.directSrc)
    : (streamMode
      ? apiBase + '/api/stream/' + current.id + '?t=' + at + '&q=' + q
      : apiBase + '/api/media/' + current.id);
  video.src = resolvedSrc;
  attachSubs();
  video.playbackRate = Number(speedControl.value);
  if (autoplay && !pendingAutoplay) video.play().catch(error => {
    if (!['AbortError', 'NotSupportedError'].includes(error.name)) { $('busy').hidden = true; toast('Press play to start playback.'); }
  });
}

function addRecent(resolved) {
  recent = [{ url: resolved.sourceUrl, title: resolved.title, host: resolved.host }, ...recent.filter(r => r.url !== resolved.sourceUrl)].slice(0, 12);
  save('recent', recent);
  renderRecent();
}
function renderRecent() {
  $('recentSection').hidden = !recent.length;
  $('recentList').replaceChildren(...recent.map(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-item';
    const meta = document.createElement('div');
    meta.className = 'recent-meta';
    const title = document.createElement('div');
    title.className = 'recent-title';
    title.textContent = item.title || item.url;
    const url = document.createElement('div');
    url.className = 'recent-url';
    url.textContent = (item.host ? item.host + ' · ' : '') + item.url;
    meta.append(title, url);
    const play = document.createElement('span');
    setIcon(play, 'play');
    btn.append(meta, play);
    btn.onclick = () => { $('streamUrl').value = item.url; streamUrl(item.url); };
    return btn;
  }));
}
$('clearRecent').onclick = () => { recent = []; save('recent', recent); renderRecent(); };

function playDirectClientMedia({ title, sourceUrl, host, directSrc, addToRecent = true }) {
  current = {
    id: 'local-' + Date.now(),
    title: title || host || 'Video',
    sourceUrl: sourceUrl || '',
    host: host || '',
    duration: 0,
    width: 0,
    height: 0,
    codec: '',
    isLive: false,
    directPlayable: true,
    directSrc,
  };
  base = 0;
  pendingSeek = null;
  abrForceFallback = false;
  resetAutoAdaptation();
  syncQualityLabels();
  clearSubs();
  $('welcome').hidden = true;
  $('theater').classList.remove('is-idle');
  $('closeVideo').hidden = false;
  $('nowTitle').textContent = current.title;
  $('nowTitle').title = current.sourceUrl || current.title;
  $('duration').textContent = '0:00';
  $('codecChip').textContent = host || 'Browser';
  $('codecChip').hidden = false;
  document.title = current.title + ' — Media Bridge';
  if (addToRecent && sourceUrl) addRecent({ sourceUrl, title: current.title, host });
  source(0);
  $('theater').scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
}

function openLocalVideoFile(file) {
  if (!file) return;
  if (localBlobUrl) URL.revokeObjectURL(localBlobUrl);
  localBlobUrl = URL.createObjectURL(file);
  const dot = file.name.lastIndexOf('.');
  const title = dot > 0 ? file.name.slice(0, dot) : file.name;
  playDirectClientMedia({ title, sourceUrl: '', host: 'Local file', directSrc: localBlobUrl, addToRecent: false });
}

async function streamUrl(raw) {
  if (resolving) return;
  const target = String(raw || $('streamUrl').value).trim();
  if (!target) { $('streamUrl').focus(); return; }
  if (staticMode) {
    let parsed;
    try { parsed = new URL(target); } catch { toast('Enter a valid https:// direct video URL or open a local file.'); return; }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      toast('Browser mode supports http/https direct video links or local files.');
      return;
    }
    if (!DIRECT_BROWSER_MEDIA_RE.test(parsed.pathname)) {
      toast('YouTube / webpage / M3U8 links need the Stream Node.js + yt-dlp + FFmpeg server. Direct .mp4/.webm links & local files work here.');
      return;
    }
    const safeUrl = safeMediaUrl(parsed.toString());
    if (!safeUrl) { toast('Enter a valid http/https direct video URL.'); return; }
    const name = decodeURIComponent(parsed.pathname.split('/').pop() || parsed.hostname);
    playDirectClientMedia({ title: name, sourceUrl: safeUrl, host: parsed.hostname, directSrc: safeUrl, addToRecent: true });
    return;
  }
  resolving = true;
  $('streamBtn').disabled = true;
  $('streamBtn').lastElementChild.textContent = 'Resolving…';
  try {
    const resolved = await api('/api/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve' },
      body: JSON.stringify({ url: target }),
    });
    current = {
      id: resolved.id,
      title: resolved.title || resolved.host || 'Online Video',
      sourceUrl: resolved.sourceUrl,
      host: resolved.host || '',
      duration: resolved.isLive ? 0 : (Number(resolved.duration) || 0),
      width: resolved.width || 0,
      height: resolved.height || 0,
      codec: resolved.codec || '',
      isLive: !!resolved.isLive,
      directPlayable: !!resolved.directPlayable,
    };
    base = 0;
    pendingSeek = null;
    abrForceFallback = false;
    resetAutoAdaptation();
    syncQualityLabels();
    clearSubs();
    $('welcome').hidden = true;
    $('theater').classList.remove('is-idle');
    $('closeVideo').hidden = false;
    $('nowTitle').textContent = current.title;
    $('nowTitle').title = current.sourceUrl;
    $('duration').textContent = current.isLive ? 'LIVE' : time(current.duration);
    const chip = [current.host, current.height ? current.height + 'p' : '', current.codec ? current.codec.toUpperCase() : ''].filter(Boolean).join(' · ');
    $('codecChip').textContent = chip;
    $('codecChip').hidden = !chip;
    document.title = current.title + ' — Media Bridge';
    addRecent(resolved);
    source(0);
    $('theater').scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
  } catch (error) {
    toast(error.message || 'Could not resolve this video link.');
  } finally {
    resolving = false;
    $('streamBtn').disabled = false;
    $('streamBtn').lastElementChild.textContent = 'Stream';
  }
}

$('streamForm').onsubmit = event => { event.preventDefault(); streamUrl(); };
$('pasteBtn').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) { $('streamUrl').value = text.trim(); $('streamUrl').focus(); }
  } catch { toast('Paste directly into the link box.'); $('streamUrl').focus(); }
};

function seek(to) {
  if (!current || current.isLive) return;
  $('replayOverlay').hidden = true;
  const total = duration();
  to = Math.max(0, total ? Math.min(to, Math.max(0, total - .2)) : to);
  $('elapsed').textContent = time(to);
  $('seek').value = total ? Math.min(1000, to / total * 1000) : 0;
  fillRange($('seek'));
  if (abrState && isAbrMode()) {
    const state = abrState;
    const range = bufferedRangeAt(to);
    if (range && to <= range[1] - 0.35) {
      pendingSeek = null;
      state.pendingSeekTarget = null;
      video.currentTime = to;
      if (range[1] - to < ABR_TARGET_BUFFER && state.mediaSource?.readyState === 'open') {
        state.nextSeg = Math.max(0, Math.floor(range[1] / ABR_SEG_LEN));
        state.eof = false;
        pumpAbr(state);
      }
    } else if (!state.mediaSource || state.mediaSource.readyState !== 'open') {
      startAbrPlayback(to, !video.paused);
    } else {
      state.epoch++;
      state.abortCtrl?.abort();
      state.pumping = true;
      state.eof = false;
      state.needInitNext = true;
      state.pendingSeekTarget = to;
      pendingSeek = to;
      state.nextSeg = Math.max(0, Math.floor(to / ABR_SEG_LEN));
      $('busy').hidden = false;
      $('busyText').textContent = 'Seeking stream…';
      try { video.currentTime = to; } catch {}
      state.pumping = false;
      pumpAbr(state);
    }
    showControls();
    return;
  }
  if (isServerStream()) source(to, !video.paused);
  else { pendingSeek = null; video.currentTime = to; }
  showControls();
}
function replayCurrent() {
  if (!current) return;
  $('replayOverlay').hidden = true;
  $('playerError').hidden = true;
  if ((isServerStream() || isAbrMode() || abrState) && !current.isLive) {
    source(0, true);
  } else {
    seek(0);
    video.play().catch(() => toast('Could not start playback.'));
  }
}
function togglePlay() {
  if (!current) return $('streamUrl').focus();
  if (video.ended) { replayCurrent(); return; }
  if (video.paused) video.play().catch(() => toast('Could not start playback.'));
  else video.pause();
}

$('replayBtn').onclick = replayCurrent;
$('play').onclick = togglePlay;
let suppressVideoClick = false;
video.onclick = () => { if (suppressVideoClick) { suppressVideoClick = false; return; } togglePlay(); };
video.ondblclick = fullscreen;

function updateLoopUI() {
  $('repeat').classList.toggle('on', prefs.loop);
  $('repeat').setAttribute('aria-pressed', String(prefs.loop));
  $('repeat').title = 'Loop: ' + (prefs.loop ? 'on' : 'off');
  $('loopSetting').checked = prefs.loop;
}
$('repeat').onclick = () => { prefs.loop = !prefs.loop; save('prefs', prefs); updateLoopUI(); toast('Loop ' + (prefs.loop ? 'on.' : 'off.')); };
$('loopSetting').onchange = () => { prefs.loop = $('loopSetting').checked; save('prefs', prefs); updateLoopUI(); };

let busyDelayTimer = null;
let fullscreenTransitionAt = 0;
let pendingAutoplay = false;
function clearBusy() {
  clearTimeout(busyDelayTimer);
  busyDelayTimer = null;
  $('busy').hidden = true;
}
function showBusySoon(message = 'Buffering stream…', delay = 220) {
  if (!current) return;
  $('busyText').textContent = message;
  clearTimeout(busyDelayTimer);
  busyDelayTimer = setTimeout(() => {
    busyDelayTimer = null;
    if (current && !video.paused && !video.ended && video.readyState < 3) $('busy').hidden = false;
  }, delay);
}

let seekingBar = false;
function captureDuration() {
  if (current && !current.isLive && !isServerStream() && Number.isFinite(video.duration) && video.duration > 0) {
    current.duration = video.duration;
  }
}
function syncSeekInput() {
  const total = duration();
  $('elapsed').textContent = time(position());
  $('duration').textContent = current?.isLive ? 'LIVE' : time(total);
  $('seek').disabled = !current || !!current.isLive || !total;
  if (document.activeElement !== $('seek') && !seekingBar && !pointerEngaged) {
    $('seek').value = total ? Math.min(1000, position() / total * 1000) : 0;
  }
  fillRange($('seek'));
  updateBuffered();
}
video.addEventListener('loadedmetadata', () => {
  captureDuration();
  if (pendingSeek !== null) {
    if (abrState && isAbrMode() && abrState.pendingSeekTarget !== null) {
      // Keep pendingSeek until appendAbrSegment seeks to the buffered segment.
    } else if (!isServerStream() && pendingSeek > 0) {
      const target = pendingSeek;
      try { video.currentTime = target; } catch {}
      if (Math.abs((video.currentTime || 0) - target) < 0.35) {
        pendingSeek = null;
        if (pendingAutoplay) {
          pendingAutoplay = false;
          video.play().catch(() => {});
        }
      }
    } else {
      pendingSeek = null;
    }
  }
  video.playbackRate = Number(speedControl.value);
  syncSeekInput();
});
video.addEventListener('durationchange', () => {
  captureDuration();
  syncSeekInput();
});
let lastBufferedKey = '';
function clearBufferedBar() {
  lastBufferedKey = '';
  $('buffered').replaceChildren();
}
function updateBuffered() {
  const total = duration();
  if (!total) { clearBufferedBar(); return; }
  const parts = [];
  for (let i = 0; i < video.buffered.length; i++) {
    const start = Math.max(0, video.buffered.start(i) + base);
    const end = Math.min(total, video.buffered.end(i) + base);
    if (end > start) parts.push([start / total * 100, (end - start) / total * 100]);
  }
  const key = parts.map(p => p[0].toFixed(2) + ':' + p[1].toFixed(2)).join('|');
  if (key === lastBufferedKey) return;
  lastBufferedKey = key;
  $('buffered').replaceChildren(...parts.map(([left, width]) => {
    const s = document.createElement('span');
    s.style.left = left + '%'; s.style.width = width + '%';
    return s;
  }));
}
video.addEventListener('progress', updateBuffered);
video.addEventListener('loadeddata', updateBuffered);
video.addEventListener('seeked', () => {
  pendingSeek = null;
  if (abrState) abrState.pendingSeekTarget = null;
  if (pendingAutoplay) {
    pendingAutoplay = false;
    video.play().catch(() => {});
  }
  syncSeekInput();
});
video.addEventListener('timeupdate', () => {
  if (abrState && isAbrMode()) pumpAbr(abrState);
  if (pendingSeek !== null) return;
  if (!video.paused && video.readyState >= 3) clearBusy();
  syncSeekInput();
  if (!abrState && prefs.quality === 'auto' && autoPlaybackStarted && !video.paused && autoQuality !== 'original' && autoPlayingSince && Date.now() - autoPlayingSince >= 45000) {
    const conn = navigator.connection;
    if (!conn?.saveData && (!conn?.downlink || conn.downlink >= 3)) {
      const up = stepQualityUp(autoQuality);
      if (up) { autoLastStepUpAt = Date.now(); applyAutoQuality(up, 'recover', false); }
      else autoPlayingSince = Date.now();
    }
  }
});
video.addEventListener('playing', () => {
  clearBusy();
  $('replayOverlay').hidden = true;
  setIcon($('play'), 'pause');
  $('play').title = 'Play or pause (Space)';
  $('play').setAttribute('aria-label', 'Play or pause');
  autoPlaybackStarted = true;
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
  if (!autoPlayingSince) autoPlayingSince = Date.now();
  showControls();
});
video.addEventListener('waiting', () => {
  if (abrState && isAbrMode()) pumpAbr(abrState);
  showControls();
  const inFsGrace = Date.now() - fullscreenTransitionAt < 2500;
  if (current && !inFsGrace) showBusySoon('Buffering stream…', 250);
  if (prefs.quality === 'auto' && current && autoPlaybackStarted && !video.paused && pendingSeek === null && !inFsGrace && bufferedAhead() < 0.8) {
    autoPlayingSince = 0;
    if (!autoStallConfirmTimer) {
      autoStallConfirmTimer = setTimeout(() => {
        autoStallConfirmTimer = null;
        if (prefs.quality !== 'auto' || !current || video.paused || pendingSeek !== null || video.readyState >= 3 || bufferedAhead() >= 0.8) return;
        const now = Date.now();
        autoStallTimes = autoStallTimes.filter(t => now - t < 45000);
        autoStallTimes.push(now);
        if (autoStallTimes.length >= 2) {
          applyAutoQuality(stepQualityDown(autoQuality), 'stall', true);
        }
      }, 1500);
    }
    if (!autoStallTimer) {
      autoStallTimer = setTimeout(() => {
        autoStallTimer = null;
        if (prefs.quality === 'auto' && current && !video.paused && pendingSeek === null && video.readyState < 3 && bufferedAhead() < 0.8) {
          applyAutoQuality(stepQualityDown(autoQuality), 'stall', true);
        }
      }, 6000);
    }
  }
});
video.addEventListener('canplay', () => {
  if (!isServerStream() && !(abrState && isAbrMode()) && pendingSeek !== null && pendingSeek > 0) {
    const target = pendingSeek;
    if (Math.abs((video.currentTime || 0) - target) > 0.5) {
      try { video.currentTime = target; } catch {}
    } else {
      pendingSeek = null;
      if (pendingAutoplay) {
        pendingAutoplay = false;
        video.play().catch(() => {});
      }
    }
  } else if (pendingAutoplay && pendingSeek === null) {
    pendingAutoplay = false;
    video.play().catch(() => {});
  }
  clearBusy();
  updateBuffered();
  showControls();
});
video.addEventListener('canplaythrough', () => { clearBusy(); updateBuffered(); });
video.addEventListener('pause', () => {
  clearBusy();
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
  autoPlayingSince = 0;
  if (!video.ended) {
    setIcon($('play'), 'play');
    $('play').title = 'Play or pause (Space)';
    $('play').setAttribute('aria-label', 'Play or pause');
  }
  showControls();
});
video.addEventListener('ended', () => {
  clearBusy();
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  clearTimeout(autoStallConfirmTimer);
  autoStallConfirmTimer = null;
  autoPlayingSince = 0;
  if (prefs.loop && current) {
    replayCurrent();
    return;
  }
  if (current) {
    $('replayOverlay').hidden = false;
    setIcon($('play'), 'replay');
    $('play').title = 'Play again (Space)';
    $('play').setAttribute('aria-label', 'Play again');
    showControls();
  }
});
video.addEventListener('error', () => {
  if (!current) return;
  clearBusy();
  $('replayOverlay').hidden = true;
  if (abrState && !abrForceFallback) {
    const at = position();
    const resume = !video.paused;
    abrForceFallback = true;
    teardownAbr();
    source(at, resume);
    return;
  }
  if (prefs.quality === 'auto' && autoQuality === 'original') {
    if (applyAutoQuality(stepQualityDown('original') || '720', 'error', true)) return;
  }
  clearTimeout(autoStallTimer);
  autoStallTimer = null;
  $('playerError').hidden = false;
  showControls();
$('retryCompat').hidden = staticMode || !!current?.directSrc || activeQuality() !== 'original';
  $('errorText').textContent = (staticMode || current?.directSrc)
    ? 'This browser cannot play this link or codec directly (CORS or unsupported codec). For YouTube/M3U8/FFmpeg transcoding, run the Media Bridge Node.js backend.'
    : (activeQuality() !== 'original'
      ? 'Stream failed to start. Check the link or try another quality.'
      : 'This stream could not play directly. Try 720p compatible stream.');
});
$('retryCompat').onclick = () => { setQuality('720', false); if (current) source(position(), true); };

$('seek').addEventListener('pointerdown', () => { seekingBar = true; });
$('seek').addEventListener('blur', () => { seekingBar = false; $('seekTooltip').hidden = true; });
$('seek').onchange = () => {
  seekingBar = false;
  const total = duration();
  if (total) seek(Number($('seek').value) / 1000 * total);
  $('seekTooltip').hidden = true;
};
$('seek').oninput = () => {
  seekingBar = true;
  const total = duration();
  fillRange($('seek'));
  if (total) $('elapsed').textContent = time(Number($('seek').value) / 1000 * total);
};
$('seek').addEventListener('pointermove', event => {
  if (!duration()) return;
  const bounds = $('seek').getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  $('seekTooltip').textContent = time(fraction * duration());
  $('seekTooltip').style.left = Math.max(24, Math.min(bounds.width - 24, fraction * bounds.width)) + 'px';
  $('seekTooltip').hidden = false;
});
$('seek').addEventListener('pointerleave', () => { $('seekTooltip').hidden = true; });
$('volume').oninput = () => { video.volume = Number($('volume').value); video.muted = false; prefs.volume = video.volume; save('prefs', prefs); fillRange($('volume')); };
$('mute').onclick = () => { video.muted = !video.muted; };
video.addEventListener('volumechange', () => {
  $('volume').value = video.volume; fillRange($('volume'));
  setIcon($('mute'), video.muted || video.volume === 0 ? 'muted' : 'volume');
});

let idleTimer = null;
let pointerEngaged = false;
function showControls() {
  $('theater').classList.remove('controls-hidden');
  clearTimeout(idleTimer);
  if (!current || video.paused || video.ended || !$('busy').hidden || !$('playerError').hidden) return;
  idleTimer = setTimeout(() => {
    if (video.paused || video.ended || pointerEngaged || !$('busy').hidden || !$('playerError').hidden || document.querySelector('dialog[open]') || dropdowns.some(c => !c.menu.hidden)) return;
    $('theater').classList.add('controls-hidden');
  }, 3000);
}
$('theater').addEventListener('pointermove', showControls);
$('theater').addEventListener('pointerdown', event => {
  pointerEngaged = !!event.target.closest('.range');
  if ($('theater').classList.contains('controls-hidden') && event.target === video) suppressVideoClick = true;
  showControls();
});
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { seekingBar = false; if (pointerEngaged) { pointerEngaged = false; showControls(); } });

async function fullscreen() {
  try {
    fullscreenTransitionAt = Date.now();
    document.fullscreenElement ? await document.exitFullscreen() : await $('theater').requestFullscreen();
  } catch { toast('Fullscreen unavailable.'); }
}
document.addEventListener('fullscreenchange', () => {
  fullscreenTransitionAt = Date.now();
  if (document.fullscreenElement) {
    stopAmbient();
  } else if (prefs.ambient && !video.paused && !video.ended) {
    startAmbient();
  }
  if (!video.paused && video.readyState >= 3) clearBusy();
  showControls();
});
async function pip() {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (current) await video.requestPictureInPicture();
  } catch { toast('Picture in picture unavailable.'); }
}
$('fullscreen').onclick = fullscreen;
$('pip').onclick = pip;
if (!document.pictureInPictureEnabled) $('pip').disabled = true;

function clearSubs(reset = true) {
  [...video.querySelectorAll('track')].forEach(t => t.remove());
  if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
  subtitleUrl = null;
  if (reset) { subtitleText = ''; subtitleLabel = ''; }
  $('captions').classList.remove('on');
}
function attachSubs() {
  clearSubs(false);
  if (!subtitleText) return;
  const seconds = v => v.replace(',', '.').split(':').reduce((t, p) => t * 60 + Number(p), 0);
  const stamp = v => { v = Math.max(0, v); return String(Math.floor(v / 3600)).padStart(2, '0') + ':' + String(Math.floor(v / 60) % 60).padStart(2, '0') + ':' + (v % 60).toFixed(3).padStart(6, '0'); };
  const output = [];
  for (const block of subtitleText.replace(/^WEBVTT[^\n]*\n/, '').trim().split(/\n\s*\n/)) {
    const m = /(\d{2,}:\d{2}(?::\d{2})?[.,]\d{3})\s+-->\s+(\d{2,}:\d{2}(?::\d{2})?[.,]\d{3})/.exec(block);
    if (!m) continue;
    const s = seconds(m[1]) - base;
    const e = seconds(m[2]) - base;
    if (e > 0) output.push(block.replace(m[0], stamp(s) + ' --> ' + stamp(e)));
  }
  subtitleUrl = URL.createObjectURL(new Blob(['WEBVTT\n\n' + output.join('\n\n')], { type: 'text/vtt' }));
  const track = document.createElement('track');
  track.kind = 'subtitles'; track.label = subtitleLabel; track.srclang = 'en'; track.default = true; track.src = subtitleUrl;
  video.append(track);
  track.addEventListener('load', () => { track.track.mode = 'showing'; });
  $('captions').classList.add('on');
}
$('captions').onclick = () => current ? $('subFile').click() : toast('Start a stream first.');
$('subFile').onchange = async () => {
  const file = $('subFile').files[0];
  if (!file) return;
  clearSubs();
  let text = (await file.text()).replace(/^\uFEFF/, '').replace(/\r/g, '');
  if (!/^WEBVTT/.test(text)) text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  subtitleText = text; subtitleLabel = file.name;
  attachSubs(); $('subFile').value = ''; toast('Subtitles loaded.');
};
$('clearSubs').onclick = () => { clearSubs(); toast('Subtitles removed.'); };
$('screenshot').onclick = () => {
  if (!current || !video.videoWidth) return toast('Play a stream first.');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = current.title.replace(/[<>:"/\\|?*]/g, '_') + '-' + time(position()).replaceAll(':', '-') + '.png';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Screenshot saved.');
  });
};

const ambientCanvas = document.createElement('canvas');
ambientCanvas.width = 48; ambientCanvas.height = 27;
const ambientContext = ambientCanvas.getContext('2d', { willReadFrequently: true });
let ambientTimer = null;
let ambientFailed = false;
function stopAmbient() { clearTimeout(ambientTimer); ambientTimer = null; }
function ambientFrame() {
  ambientTimer = null;
  if (!prefs.ambient || document.hidden || document.fullscreenElement || !ambientContext || ambientFailed) return;
  if (video.readyState >= 2 && video.videoWidth) {
    try {
      ambientContext.drawImage(video, 0, 0, 48, 27);
      const pixels = ambientContext.getImageData(0, 0, 48, 27).data;
      const zones = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      for (let y = 0; y < 27; y += 2) for (let x = 0; x < 48; x += 2) {
        const z = zones[Math.floor(x / 16)];
        const o = (y * 48 + x) * 4;
        z[0] += pixels[o]; z[1] += pixels[o + 1]; z[2] += pixels[o + 2]; z[3]++;
      }
      zones.forEach((zone, index) => {
        const rgb = zone.slice(0, 3).map(n => n / zone[3]);
        const mean = rgb.reduce((s, n) => s + n, 0) / 3;
        const color = rgb.map(n => Math.round(Math.max(0, Math.min(255, mean + (n - mean) * 1.55))));
        document.documentElement.style.setProperty('--ambient-' + ['a', 'b', 'c'][index], color.join(' '));
      });
    } catch { ambientFailed = true; return; }
  }
  if (!video.paused && !video.ended) ambientTimer = setTimeout(ambientFrame, reducedMotion.matches || matchMedia('(pointer: coarse)').matches ? 1400 : 700);
}
function startAmbient() { stopAmbient(); ambientFrame(); }
video.addEventListener('playing', startAmbient);
video.addEventListener('seeked', startAmbient);
video.addEventListener('loadeddata', () => { ambientFailed = false; startAmbient(); });
video.addEventListener('pause', () => { stopAmbient(); ambientFrame(); });
video.addEventListener('ended', stopAmbient);
video.addEventListener('emptied', () => { ambientFailed = false; stopAmbient(); });
document.addEventListener('visibilitychange', () => document.hidden ? stopAmbient() : startAmbient());

function applyAppearance() {
  document.documentElement.dataset.theme = prefs.theme;
  document.querySelector('meta[name="theme-color"]').content = prefs.theme === 'light' ? '#eef1f6' : '#0b1018';
  document.documentElement.style.setProperty('--ambient-strength', prefs.ambient ? '.65' : '0');
  document.body.classList.toggle('no-glass', !prefs.glass);
  $('ambient').checked = prefs.ambient;
  $('glass').checked = prefs.glass;
  $('lightTheme').checked = prefs.theme === 'light';
  setIcon($('theme'), prefs.theme === 'light' ? 'moon' : 'sun');
  if (prefs.ambient) startAmbient(); else stopAmbient();
  save('prefs', prefs);
}
$('ambient').onchange = () => { prefs.ambient = $('ambient').checked; applyAppearance(); };
$('glass').onchange = () => { prefs.glass = $('glass').checked; applyAppearance(); };
$('lightTheme').onchange = () => { prefs.theme = $('lightTheme').checked ? 'light' : 'dark'; applyAppearance(); };
$('theme').onclick = () => { prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'; applyAppearance(); };

function picture() {
  prefs.brightness = Number($('brightness').value);
  prefs.contrast = Number($('contrast').value);
  video.style.filter = `brightness(${prefs.brightness}) contrast(${prefs.contrast})`;
  fillRange($('brightness')); fillRange($('contrast')); save('prefs', prefs);
}
$('brightness').oninput = $('contrast').oninput = picture;

function applyPreferences() {
  video.volume = Math.max(0, Math.min(1, Number(prefs.volume)));
  $('volume').value = video.volume;
  speedControl.set(prefs.speed);
  video.playbackRate = Number(speedControl.value);
  setQuality(prefs.quality, false);
  fitControl.set(prefs.fit);
  video.style.objectFit = prefs.fit;
  $('brightness').value = prefs.brightness;
  $('contrast').value = prefs.contrast;
  updateLoopUI();
  fillRange($('volume')); picture(); applyAppearance();
}

$('settings').onclick = $('openSettings').onclick = () => { showControls(); $('settingsDialog').showModal(); };
$('closeSettings').onclick = $('doneSettings').onclick = () => { dropdowns.forEach(d => d.close()); $('settingsDialog').close(); showControls(); };
$('shortcuts').onclick = () => $('keysDialog').showModal();
$('closeKeys').onclick = () => $('keysDialog').close();
$('resetSettings').onclick = () => {
  const at = current?.isLive ? 0 : position();
  const prevQ = activeQuality();
  prefs = { ...DEFAULTS };
  applyPreferences();
  if (prevQ !== activeQuality() && current) source(at);
  toast('Settings reset.');
};
$('closeVideo').onclick = () => {
  clearBusy();
  teardownAbr();
  abrForceFallback = false;
  resetAutoAdaptation();
  video.pause();
  current = null;
  pendingSeek = null;
  pendingAutoplay = false;
  base = 0;
  video.removeAttribute('src');
  video.load();
  clearBufferedBar();
  clearSubs();
  $('replayOverlay').hidden = $('playerError').hidden = true;
  $('welcome').hidden = false;
  $('theater').classList.add('is-idle');
  $('closeVideo').hidden = true;
  $('codecChip').hidden = true;
  $('nowLabel').textContent = 'READY TO STREAM';
  $('nowTitle').textContent = 'Paste a link above to start watching';
  $('elapsed').textContent = '0:00';
  $('duration').textContent = '0:00';
  $('seek').value = 0;
  fillRange($('seek'));
  document.title = 'Media Bridge';
};

document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]')) return;
  const tag = document.activeElement?.tagName;
  if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(tag)) { event.preventDefault(); $('streamUrl').focus(); return; }
  if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag) || event.ctrlKey || event.altKey || event.metaKey) return;
  const actions = {
    ' ': togglePlay, k: togglePlay,
    arrowleft: () => seek(position() - 5), arrowright: () => seek(position() + 5),
    j: () => seek(position() - 10), l: () => seek(position() + 10),
    arrowup: () => { video.volume = Math.min(1, video.volume + .05); prefs.volume = video.volume; save('prefs', prefs); },
    arrowdown: () => { video.volume = Math.max(0, video.volume - .05); prefs.volume = video.volume; save('prefs', prefs); },
    m: () => { video.muted = !video.muted; }, f: fullscreen, p: pip,
  };
  const action = actions[event.key.toLowerCase()];
  if (action) { event.preventDefault(); action(); }
});

$('localFileBtn').onclick = () => $('localFileInput').click();
$('localFileInput').onchange = event => {
  const file = event.target.files?.[0];
  if (file) openLocalVideoFile(file);
  event.target.value = '';
};
document.body.addEventListener('dragover', event => { event.preventDefault(); });
document.body.addEventListener('drop', event => {
  event.preventDefault();
  const file = event.dataTransfer?.files?.[0];
  if (file) openLocalVideoFile(file);
});

applyPreferences();
renderRecent();
(async () => {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (res.status === 401) return;
    if (!res.ok || !ct.includes('application/json')) throw new Error('Static host');
    const status = await res.json();
    apiBase = '';
    staticMode = false;
    if (status.abrSegmentDuration > 0) ABR_SEG_LEN = Number(status.abrSegmentDuration);
    $('lanStatus').textContent = status.publicServer ? 'Cloud server · ready' : (status.lanAccess ? 'LAN: on' : 'LAN: off');
    $('lanStatus').title = status.publicServer ? 'Connected to Node.js + yt-dlp + FFmpeg server' : (status.lanAccess ? 'PIN-protected LAN access enabled' : 'Local computer only');
  } catch {
    staticMode = true;
    $('lanStatus').textContent = 'Static web · direct URLs & files';
    $('lanStatus').title = 'Browser mode plays direct .mp4/.webm URLs and local files. Run server.js locally for YouTube, M3U8, and FFmpeg transcoding.';
    const welcomeP = document.querySelector('#welcome p');
    if (welcomeP) {
      const strong = document.createElement('strong');
      strong.textContent = '.mp4 / .webm';
      welcomeP.replaceChildren(
        document.createTextNode('Play direct '),
        strong,
        document.createTextNode(' links or open a local video file right in your browser.'),
        document.createElement('br'),
        document.createTextNode('YouTube, M3U8 & FFmpeg transcoding require the Node.js + yt-dlp backend.')
      );
    }
  }
})();
