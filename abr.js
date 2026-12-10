const { spawn } = require('child_process');
const path = require('path');

const SEG_DURATION = 2;
const MAX_CACHE_AHEAD_SEGS = 10;
const PRODUCER_IDLE_MS = 45000;
const QUALITY_ORDER = ['360', '480', '720', '1080'];

function hexByte(n) {
  return (n & 0xff).toString(16).padStart(2, '0');
}

function findBoxRecursive(buf, start, end, targetType) {
  let off = start;
  while (off + 8 <= end) {
    let size = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    let headerLen = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      size = Number(buf.readBigUInt64BE(off + 8));
      headerLen = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < headerLen || off + size > end) break;
    const boxEnd = off + size;
    if (type === targetType) return buf.subarray(off, boxEnd);
    let childOffset = -1;
    if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'dinf'].includes(type)) childOffset = off + headerLen;
    else if (type === 'stsd') childOffset = off + headerLen + 8;
    else if (['avc1', 'avc3', 'hvc1', 'hev1'].includes(type)) childOffset = off + headerLen + 78;
    else if (['mp4a', 'enca'].includes(type)) childOffset = off + headerLen + 28;
    if (childOffset > 0 && childOffset < boxEnd) {
      const found = findBoxRecursive(buf, childOffset, boxEnd, targetType);
      if (found) return found;
    }
    off = boxEnd;
  }
  return null;
}

function extractMimeFromInit(initBox) {
  if (!Buffer.isBuffer(initBox) || initBox.length < 16) {
    return 'video/mp4; codecs="avc1.4d401f, mp4a.40.2"';
  }
  let videoCodec = 'avc1.4d401f';
  const avcC = findBoxRecursive(initBox, 0, initBox.length, 'avcC');
  if (avcC && avcC.length >= 12) {
    videoCodec = `avc1.${hexByte(avcC[9])}${hexByte(avcC[10])}${hexByte(avcC[11])}`;
  }
  const mp4a = findBoxRecursive(initBox, 0, initBox.length, 'mp4a');
  const codecs = mp4a ? `${videoCodec}, mp4a.40.2` : videoCodec;
  return `video/mp4; codecs="${codecs}"`;
}

function parseTopLevelBoxes(state, chunk, onBox) {
  state.pending = state.pending.length ? Buffer.concat([state.pending, chunk]) : chunk;
  let off = 0;
  while (off + 8 <= state.pending.length) {
    let size = state.pending.readUInt32BE(off);
    const type = state.pending.toString('ascii', off + 4, off + 8);
    let headerLen = 8;
    if (size === 1) {
      if (off + 16 > state.pending.length) break;
      size = Number(state.pending.readBigUInt64BE(off + 8));
      headerLen = 16;
    }
    if (size < headerLen) break;
    if (off + size > state.pending.length) break;
    onBox(type, state.pending.subarray(off, off + size));
    off += size;
  }
  state.pending = off > 0 ? Buffer.from(state.pending.subarray(off)) : state.pending;
}

function createAbrManager({
  tool,
  presets,
  buildFfmpegHeaders,
  selectRemoteStreams,
  assertSafeRemoteUrl,
  getMaxStreams,
  log,
  options = {},
}) {
  const sessions = new Map();
  const sessionLocks = new Map();

  function withSessionLock(sessionKey, fn) {
    const prev = sessionLocks.get(sessionKey) || Promise.resolve();
    const run = prev.then(fn, fn);
    const cleanup = run.finally(() => {
      if (sessionLocks.get(sessionKey) === cleanup) sessionLocks.delete(sessionKey);
    });
    sessionLocks.set(sessionKey, cleanup);
    return run;
  }

  function buildProducerArgs(entry, quality, startSeg, maxStreams) {
    const preset = presets[quality] || presets['720'];
    const startSec = startSeg * SEG_DURATION;
    const threads = String(maxStreams === 1 ? 0 : 2);
    const scaleExpr = `scale=w=min(if(gte(iw\\,ih)\\,${preset.width}\\,${preset.height})\\,iw):h=min(if(gte(iw\\,ih)\\,${preset.height}\\,${preset.width})\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2`;

    const encodeTail = [
      '-sn',
      '-vf', scaleExpr,
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-level:v', '4.1',
      '-preset', 'veryfast',
      '-tune', 'zerolatency',
      '-g', '240',
      '-keyint_min', '240',
      '-sc_threshold', '0',
      '-force_key_frames', `expr:gte(t,n_forced*${SEG_DURATION})`,
      '-crf', preset.crf,
      '-maxrate', preset.maxrate,
      '-bufsize', preset.bufsize,
      '-threads', threads,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-ar', '48000',
      '-ac', '2',
      '-b:a', preset.audio,
      '-flush_packets', '1',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      'pipe:1',
    ];

    if (entry.mode === 'file') {
      const args = [
        '-hide_banner', '-loglevel', 'error', '-nostats',
        '-probesize', '1000000', '-analyzeduration', '1500000',
      ];
      if (startSec > 0) args.push('-ss', String(startSec));
      args.push('-i', entry.localPath, '-map', '0:v:0', '-map', '0:a:0?', ...encodeTail);
      return Promise.resolve(args);
    }

    return (async () => {
      const selected = selectRemoteStreams(entry, quality);
      const safeCheck = options.assertSafeRemoteUrl || assertSafeRemoteUrl;
      await safeCheck(selected.videoUrl, { lookup: options.lookup, skipDns: options.skipDns });
      if (selected.audioUrl) await safeCheck(selected.audioUrl, { lookup: options.lookup, skipDns: options.skipDns });
      const headersArg = buildFfmpegHeaders(selected.headers);
      const addInput = url => {
        const part = ['-thread_queue_size', '1024', '-probesize', '1000000', '-analyzeduration', '1500000'];
        if (headersArg) part.push('-headers', headersArg);
        if (!selected.isHls) part.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5');
        if (startSec > 0 && !entry.isLive) part.push('-ss', String(startSec));
        part.push('-i', url);
        return part;
      };
      const args = ['-hide_banner', '-loglevel', 'error', '-nostats', ...addInput(selected.videoUrl)];
      if (selected.audioUrl) args.push(...addInput(selected.audioUrl));
      args.push('-map', '0:v:0', '-map', selected.audioUrl ? '1:a:0?' : '0:a:0?', ...encodeTail);
      return args;
    })();
  }

  function destroyProducer(producer, reason = '') {
    if (!producer || producer.closed) return;
    producer.closed = true;
    clearTimeout(producer.idleTimer);
    if (producer.child && producer.child.exitCode === null) {
      try { producer.child.stdout.resume(); } catch {}
      try { producer.child.kill(); } catch {}
    }
    const waiters = producer.waiters.splice(0);
    for (const w of waiters) w.reject(new Error(reason || 'ABR stream interrupted.'));
  }

  function evictExcessProducers(keepKey) {
    const limit = Math.max(1, Number(getMaxStreams?.() || 1));
    if (sessions.size < limit) return;
    const ordered = [...sessions.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (sessions.size >= limit && ordered.length) {
      const [key, prod] = ordered.shift();
      if (key === keepKey) continue;
      sessions.delete(key);
      destroyProducer(prod, 'Replaced by a newer stream.');
    }
  }

  async function spawnProducer(sessionKey, entry, quality, startSeg) {
    evictExcessProducers(sessionKey);
    const args = await buildProducerArgs(entry, quality, startSeg, Math.max(1, Number(getMaxStreams?.() || 1)));
    const producer = {
      key: sessionKey,
      entryId: entry.id,
      quality,
      startSeg,
      producerStart: startSeg * SEG_DURATION,
      emittedCount: 0,
      lastRequestedSeg: startSeg - 1,
      initBoxes: [],
      initBox: null,
      mime: 'video/mp4; codecs="avc1.4d401f, mp4a.40.2"',
      currentMoof: null,
      segments: new Map(),
      waiters: [],
      eof: false,
      closed: false,
      errorMessage: '',
      lastUsed: Date.now(),
      idleTimer: null,
      child: null,
    };

    const touchIdle = () => {
      clearTimeout(producer.idleTimer);
      producer.idleTimer = setTimeout(() => {
        if (sessions.get(sessionKey) === producer) sessions.delete(sessionKey);
        destroyProducer(producer, 'ABR producer idle timeout.');
      }, PRODUCER_IDLE_MS);
    };
    touchIdle();
    producer.touch = touchIdle;

    const wakeWaiters = () => {
      const pending = producer.waiters.splice(0);
      for (const w of pending) w.resolve();
    };

    const parseState = { pending: Buffer.alloc(0) };
    let stderr = '';
    const child = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    producer.child = child;
    log('FFMPEG', `ABR: ${entry.title || path.basename(entry.localPath || 'stream')} | ${quality}p | seg=${startSeg} (${producer.producerStart}s)`);

    child.stderr.on('data', bytes => {
      stderr = (stderr + bytes.toString()).slice(-1500);
    });

    child.stdout.on('data', chunk => {
      if (producer.closed) return;
      parseTopLevelBoxes(parseState, chunk, (type, box) => {
        if (type === 'ftyp' || type === 'moov') {
          producer.initBoxes.push(Buffer.from(box));
          if (type === 'moov') {
            producer.initBox = Buffer.concat(producer.initBoxes);
            producer.mime = extractMimeFromInit(producer.initBox);
          }
        } else if (type === 'moof') {
          producer.currentMoof = Buffer.from(box);
        } else if (type === 'mdat' && producer.currentMoof) {
          const segIndex = producer.startSeg + producer.emittedCount++;
          const data = Buffer.concat([producer.currentMoof, box]);
          producer.currentMoof = null;
          producer.segments.set(segIndex, { data, sentInit: false });
          if (segIndex - producer.lastRequestedSeg >= MAX_CACHE_AHEAD_SEGS) {
            try { child.stdout.pause(); } catch {}
          }
          wakeWaiters();
        }
      });
    });

    child.on('error', err => {
      producer.errorMessage = err.message;
      producer.closed = true;
      const waiters = producer.waiters.splice(0);
      for (const w of waiters) w.reject(err);
    });

    child.on('close', code => {
      clearTimeout(producer.idleTimer);
      if (producer.closed) return;
      if (code === 0 || producer.emittedCount > 0) {
        producer.eof = true;
        wakeWaiters();
      } else {
        producer.errorMessage = stderr.trim() || `FFmpeg exited with code ${code}`;
        const waiters = producer.waiters.splice(0);
        for (const w of waiters) w.reject(new Error(producer.errorMessage));
      }
    });

    sessions.set(sessionKey, producer);
    return producer;
  }

  async function getSegment({ sessionKey, entry, quality, segIndex, needInit = false, signal = null }) {
    if (!QUALITY_ORDER.includes(quality)) throw new Error('Invalid ABR quality.');
    if (!Number.isInteger(segIndex) || segIndex < 0) throw new Error('Invalid segment index.');
    if (signal?.aborted) throw Object.assign(new Error('Request aborted.'), { name: 'AbortError' });

    let forceInit = false;
    const producer = await withSessionLock(sessionKey, async () => {
      if (signal?.aborted) throw Object.assign(new Error('Request aborted.'), { name: 'AbortError' });
      let currentProd = sessions.get(sessionKey);
      const highestProduced = currentProd ? currentProd.startSeg + currentProd.emittedCount - 1 : -1;
      const isHitOrNear = currentProd && !currentProd.closed && currentProd.quality === quality &&
        (currentProd.segments.has(segIndex) || (segIndex >= currentProd.startSeg && segIndex <= highestProduced + 4 && !currentProd.eof));

      if (!isHitOrNear) {
        if (currentProd) {
          sessions.delete(sessionKey);
          destroyProducer(currentProd, 'ABR switched quality or seek position.');
        }
        currentProd = await spawnProducer(sessionKey, entry, quality, segIndex);
        forceInit = true;
      }
      return currentProd;
    });

    producer.touch();
    producer.lastUsed = Date.now();
    producer.lastRequestedSeg = Math.max(producer.lastRequestedSeg, segIndex);
    if (producer.child && producer.child.exitCode === null) {
      const ahead = (producer.startSeg + producer.emittedCount - 1) - producer.lastRequestedSeg;
      if (ahead < MAX_CACHE_AHEAD_SEGS) {
        try { producer.child.stdout.resume(); } catch {}
      }
    }

    while (!producer.segments.has(segIndex)) {
      if (signal?.aborted) throw Object.assign(new Error('Request aborted.'), { name: 'AbortError' });
      if (producer.eof) {
        return {
          eof: true,
          empty: true,
          segIndex,
          quality,
          producerStart: producer.producerStart,
          mime: producer.mime,
          hasInit: false,
          data: Buffer.alloc(0),
        };
      }
      if (producer.closed || producer.errorMessage) {
        throw new Error(producer.errorMessage || 'ABR stream interrupted.');
      }
      await new Promise((resolve, reject) => {
        const waiter = { resolve, reject };
        const onAbort = () => {
          const idx = producer.waiters.indexOf(waiter);
          if (idx >= 0) producer.waiters.splice(idx, 1);
          reject(Object.assign(new Error('Request aborted.'), { name: 'AbortError' }));
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        waiter.resolve = () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        };
        waiter.reject = err => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        };
        producer.waiters.push(waiter);
      });
    }

    const seg = producer.segments.get(segIndex);
    for (const key of producer.segments.keys()) {
      if (key < segIndex - 1) producer.segments.delete(key);
    }

    const includeInit = (needInit || forceInit || segIndex === producer.startSeg) && !!producer.initBox;
    const data = includeInit ? Buffer.concat([producer.initBox, seg.data]) : seg.data;
    const isLast = producer.eof && segIndex === (producer.startSeg + producer.emittedCount - 1);

    return {
      eof: isLast,
      empty: false,
      segIndex,
      quality,
      producerStart: producer.producerStart,
      mime: producer.mime,
      hasInit: includeInit,
      data,
    };
  }

  function activeCount() {
    let n = 0;
    for (const p of sessions.values()) {
      if (!p.closed && p.child && p.child.exitCode === null) n++;
    }
    return n;
  }

  function closeSessionPrefix(entryId) {
    for (const [key, prod] of sessions) {
      if (prod.entryId === entryId) {
        sessions.delete(key);
        destroyProducer(prod, 'Stream entry removed.');
      }
    }
  }

  function closeAll() {
    for (const [key, prod] of sessions) {
      sessions.delete(key);
      destroyProducer(prod, 'Server closed.');
    }
  }

  return {
    SEG_DURATION,
    QUALITY_ORDER,
    getSegment,
    activeCount,
    closeSessionPrefix,
    closeAll,
    _internal: { extractMimeFromInit, parseTopLevelBoxes },
  };
}

module.exports = {
  SEG_DURATION,
  QUALITY_ORDER,
  extractMimeFromInit,
  parseTopLevelBoxes,
  createAbrManager,
};
