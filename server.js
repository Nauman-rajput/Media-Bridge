'use strict';

// Media Bridge — Self-hosted local media and online streaming server (Node 22+, built-in modules only).
const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');
const { fileURLToPath } = require('node:url');
const { PassThrough } = require('node:stream');
const { spawn, execFile } = require('node:child_process');
const {
  assertSafeRemoteUrl,
  buildFfmpegHeaders,
  openRemoteHttp,
  selectRemoteStreams,
  resolveRemoteMedia,
} = require('./remote-stream');
const { createAbrManager } = require('./abr');

const SESSION_MS = 12 * 60 * 60 * 1000;
const LOCKOUT_MS = 5 * 60 * 1000;
const COOKIE = 'stream_session';
const VIRTUAL_IFACE_RE = /vethernet|virtualbox|vbox|vmware|docker|br-|virbr|wsl|hyper-v|hamachi|zerotier|tailscale|tun|tap|utun|loopback/i;
const QUALITY_PRESETS = {
  '360':  { width: 640,  height: 360,  crf: '26', maxrate: '900k',   bufsize: '1800k',  audio: '96k' },
  '480':  { width: 854,  height: 480,  crf: '25', maxrate: '1500k',  bufsize: '3000k',  audio: '128k' },
  '720':  { width: 1280, height: 720,  crf: '23', maxrate: '3000k',  bufsize: '6000k',  audio: '160k' },
  '1080': { width: 1920, height: 1080, crf: '22', maxrate: '5500k',  bufsize: '11000k', audio: '192k' },
};
const VIDEO_MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.ogv': 'video/ogg', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv',
  '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg', '.3gp': 'video/3gpp',
};

function privateIPv4(address) {
  if (net.isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function getLanAddresses(interfaces = os.networkInterfaces()) {
  const list = [];
  for (const [name, addresses] of Object.entries(interfaces || {})) {
    for (const item of addresses || []) {
      if (!item.internal && item.family === 'IPv4' && privateIPv4(item.address)) {
        list.push({ name, address: item.address, virtual: VIRTUAL_IFACE_RE.test(name) });
      }
    }
  }
  return list.sort((a, b) => Number(a.virtual) - Number(b.virtual));
}

function normalizeIP(address = '') {
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

function loopback(address) {
  return address === '127.0.0.1' || address === '::1';
}

function parseHost(value) {
  const match = /^(localhost|\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(value || '');
  if (!match || (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535))) return null;
  const name = match[1];
  if (name !== 'localhost' && net.isIP(name) !== 4) return null;
  return { name, local: name === 'localhost' || name === '127.0.0.1' };
}

function validateConfig(input = {}) {
  const config = {
    port: 8010,
    logRequests: true,
    lanAccess: false,
    publicServer: false,
    corsOrigin: '',
    lanPin: '',
    maxCompatibleStreams: 4,
    ...input,
  };
  if (typeof config.lanAccess !== 'boolean') throw new Error('lanAccess must be true or false.');
  if (typeof config.publicServer !== 'boolean') throw new Error('publicServer must be true or false.');
  if (config.lanAccess && (typeof config.lanPin !== 'string' || !/^\d{4,}$/.test(config.lanPin))) {
    throw new Error('LAN refused: lanPin must be a string containing at least 4 digits. Set lanAccess=false or configure a PIN.');
  }
  if (!Number.isInteger(config.maxCompatibleStreams) || config.maxCompatibleStreams < 1) {
    throw new Error('maxCompatibleStreams must be an integer of at least 1.');
  }
  config.maxCompatibleStreams = Math.min(8, config.maxCompatibleStreams);
  if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535) throw new Error('Invalid port.');
  return config;
}

function pinPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0b1018">
<title>Unlock Media Bridge</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#0b1018;color:#f1f4f9;font:16px system-ui;padding:24px}
main{width:min(100%,400px);background:#192334;border:1px solid #3b475b;border-radius:24px;padding:32px}b{display:inline-grid;place-items:center;background:#edb877;color:#17130e;width:48px;height:48px;border-radius:12px;font:32px Georgia}
h1{font:28px Georgia}p{color:#b9c3d4;line-height:1.6}label{display:block;margin:24px 0 8px}input,button{width:100%;height:48px;border-radius:12px;font:inherit}input{border:1px solid #64748b;background:#0b1018;color:#fff;padding:12px}button{border:0;background:#edb877;color:#17130e;font-weight:650;margin-top:16px;cursor:pointer}input:focus-visible,button:focus-visible{outline:3px solid #edb877;outline-offset:4px}#message{min-height:48px;font-size:14px;color:#ffcbad}.note{font-size:13px}
</style></head><body><main><b aria-hidden="true">M</b><h1>Media Bridge</h1><p>Enter the PIN configured on your computer to access your Media Bridge server.</p><form id="unlock"><label for="pin">Access PIN</label><input id="pin" type="password" inputmode="numeric" pattern="[0-9]{4,}" minlength="4" autocomplete="off" required autofocus><button>Unlock Media Bridge</button></form><p id="message" role="status"></p><p class="note">Trusted home Wi-Fi only. This connection uses plain HTTP.</p></main><script>
document.getElementById('unlock').addEventListener('submit',async event=>{event.preventDefault();const button=event.currentTarget.querySelector('button'),message=document.getElementById('message');button.disabled=true;try{const response=await fetch('/auth',{method:'GET',headers:{'X-STREAM-PIN':document.getElementById('pin').value},cache:'no-store'});const result=await response.json();if(response.ok){location.replace('/');return;}message.textContent=result.error||'Could not unlock.';}catch{message.textContent='Cannot reach the computer. Check your Wi-Fi and try again.';}finally{document.getElementById('pin').value='';button.disabled=false;}});
</script></body></html>`;
}

function createStreamServer(input = {}, options = {}) {
  const config = validateConfig(input);
  const now = options.now || Date.now;
  const baseDirectory = options.baseDirectory || __dirname;
  const publicRoot = path.join(baseDirectory, 'public');
  const maxStreams = config.maxCompatibleStreams;
  const sessions = new Map();
  const attempts = new Map();
  const clients = new Map();
  const remoteStreams = new Map();
  const children = new Set();
  const stoppingChildren = new Set();
  let activeStreams = 0;
  const abr = createAbrManager({
    tool,
    presets: QUALITY_PRESETS,
    buildFfmpegHeaders,
    selectRemoteStreams,
    assertSafeRemoteUrl,
    getMaxStreams: () => Math.max(1, maxStreams - activeStreams),
    log,
    options,
  });

  function log(level, message) {
    const clean = String(message).replace(/[\r\n\x00-\x1f\x7f]/g, ' ').slice(0, 1600);
    const time = new Date(now()).toLocaleTimeString('en-GB', { hour12: false });
    (options.log || console.log)(`[${time}] [${level}] ${clean}`);
  }

  function tool(name) {
    const envKey = name.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_PATH';
    if (process.env[envKey]) return process.env[envKey];
    const toolsCandidates = [
      config.toolsFolder,
      path.resolve(baseDirectory, '../ffmpeg'),
      path.resolve(baseDirectory, 'ffmpeg'),
      path.resolve(process.cwd(), '../ffmpeg'),
    ].filter(Boolean);
    const suffix = process.platform === 'win32' ? '.exe' : '';
    for (const dir of toolsCandidates) {
      const bin = path.join(dir, name + suffix);
      if (fs.existsSync(bin)) return bin;
    }
    return name + suffix;
  }

  function json(res, status, value, extra = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(value));
  }

  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }

  function logRequest(req, res) {
    const started = now();
    const label = `${req.method} ${(req.url || '/').split('?')[0]}`;
    if (config.logRequests) log('REQUEST', label + (req.headers.range ? ' | ' + req.headers.range : ''));
    let complete = false;
    res.on('finish', () => {
      complete = true;
      if (config.logRequests) log('HTTP', `${res.statusCode} ${label} | ${now() - started} ms`);
    });
    res.on('close', () => {
      if (!complete && config.logRequests) log('CLOSED', `${label} | browser closed the request`);
    });
  }

  function pruneAuthentication() {
    for (const [token, session] of sessions) if (session.expires <= now()) sessions.delete(token);
    for (const [ip, state] of attempts) if (state.until <= now()) attempts.delete(ip);
    for (const [ip, expires] of clients) if (expires <= now()) clients.delete(ip);
  }

  function authenticated(req, ip) {
    const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})(?:;|$)`).exec(req.headers.cookie || '');
    if (!match) return false;
    const session = sessions.get(match[1]);
    return !!session && session.ip === ip && session.expires > now();
  }

  function unlock(req, res, ip) {
    const state = attempts.get(ip);
    if (state && state.locked && state.until > now()) {
      const seconds = Math.ceil((state.until - now()) / 1000);
      return json(res, 429, { error: `Too many attempts. Try again in ${seconds} seconds.` }, { 'Retry-After': String(seconds) });
    }
    const supplied = String(req.headers['x-stream-pin'] || '');
    const digest = value => crypto.createHash('sha256').update(value).digest();
    const valid = crypto.timingSafeEqual(digest(supplied), digest(config.lanPin));
    if (!valid) {
      const count = (state?.count || 0) + 1;
      const locked = count >= 5;
      attempts.set(ip, { count, locked, until: now() + LOCKOUT_MS });
      if (attempts.size > 10000) attempts.delete(attempts.keys().next().value);
      log('AUTH', `${ip}: rejected PIN${locked ? ' (locked for 5 minutes)' : ''}`);
      return json(res, locked ? 429 : 401, { error: locked ? 'Too many attempts. Wait 5 minutes.' : 'Incorrect PIN. Try again.' }, locked ? { 'Retry-After': '300' } : {});
    }
    attempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    if (sessions.size >= 10000) sessions.delete(sessions.keys().next().value);
    sessions.set(token, { ip, expires: now() + SESSION_MS });
    log('AUTH', `${ip}: session unlocked for 12 hours`);
    return json(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
  }

  async function sendAsset(req, res, file, type) {
    const stat = await fsp.stat(file);
    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    if (['GET', 'HEAD'].includes(req.method) && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { 'Cache-Control': 'no-cache', 'ETag': etag, 'Last-Modified': stat.mtime.toUTCString() });
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'ETag': etag,
      'Last-Modified': stat.mtime.toUTCString(),
    });
    if (req.method === 'HEAD' || stat.size === 0) return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  function formatMediaTime(totalSeconds) {
    const sec = Math.max(0, Number(totalSeconds) || 0);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = (sec % 60).toFixed(1).padStart(4, '0');
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`;
  }

  async function runFfmpegStream(req, res, args, label, startOffset = 0) {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const waitingSince = Date.now();
    while (activeStreams >= maxStreams && stoppingChildren.size && Date.now() - waitingSince < 750) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (res.destroyed) return;
    if (activeStreams >= maxStreams) return json(res, 503, { error: `All ${maxStreams} active stream slot(s) are busy. Close another stream and retry.` });
    activeStreams++;
    let released = false;
    let disconnected = false;
    const release = () => { if (!released) { released = true; activeStreams--; } };
    const child = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const buffer = new PassThrough({ highWaterMark: 16 * 1024 * 1024 });
    buffer.on('error', () => res.destroy());
    children.add(child);
    let errors = '';
    let pending = '';
    const progress = {};
    child.stderr.on('data', bytes => {
      pending += bytes.toString();
      let index;
      while ((index = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, index).trim();
        pending = pending.slice(index + 1);
        const match = /^([a-z_]+)=(.*)$/.exec(line);
        if (match) {
          progress[match[1]] = match[2];
          if (match[1] === 'progress') {
            const outUs = Number(progress.out_time_us);
            const timeline = Number.isFinite(outUs) && outUs >= 0
              ? formatMediaTime(startOffset + outUs / 1e6)
              : (progress.out_time || '?');
            log('FFMPEG', `${label} | ${timeline} | speed ${progress.speed || '?'}`);
          }
        } else if (line) errors = (errors + line + ' ').slice(-2000);
      }
    });
    child.on('error', error => {
      log('ERROR', 'Cannot start FFmpeg: ' + error.message);
      release();
      buffer.destroy();
      if (!res.headersSent) json(res, 503, { error: 'FFmpeg was not found. Check toolsFolder in config.json.' });
      else res.destroy();
    });
    child.stdout.once('data', chunk => {
      if (res.destroyed) { buffer.destroy(); return; }
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
      buffer.write(chunk);
      child.stdout.pipe(buffer);
      buffer.pipe(res);
    });
    child.on('close', (code, signal) => {
      children.delete(child);
      stoppingChildren.delete(child);
      release();
      if (disconnected) log('FFMPEG', 'Stopped: browser closed ' + label);
      else if (code === 0) log('FFMPEG', 'Finished: ' + label);
      else log('ERROR', `FFmpeg exited ${code ?? signal}: ${errors || 'stream failed'}`);
      if (!res.headersSent) { buffer.destroy(); json(res, 422, { error: 'Unable to stream this video. Check the link or quality and retry.' }); }
      else if (code) { buffer.destroy(); res.destroy(); }
      else buffer.end();
    });
    res.on('close', () => {
      disconnected = !res.writableFinished;
      buffer.destroy();
      if (child.exitCode === null) { stoppingChildren.add(child); child.kill(); }
    });
  }

  function pruneRemoteStreams() {
    const cutoff = now() - 2 * 60 * 60 * 1000;
    for (const [id, entry] of remoteStreams) {
      if (entry.createdAt < cutoff) remoteStreams.delete(id);
    }
    while (remoteStreams.size > 50) {
      remoteStreams.delete(remoteStreams.keys().next().value);
    }
  }

  function probeLocalFile(file) {
    return new Promise(resolve => {
      execFile(tool('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', file],
        { timeout: 10000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, out) => {
          if (error) return resolve({});
          try {
            const data = JSON.parse(out);
            const v = (data.streams || []).find(s => s.codec_type === 'video') || {};
            resolve({ duration: Number(data.format?.duration) || 0, width: v.width || 0, height: v.height || 0, codec: v.codec_name || '' });
          } catch { resolve({}); }
        });
    });
  }

  async function resolveLocalFile(rawInput) {
    let filePath;
    if (/^file:\/\//i.test(rawInput)) {
      try { filePath = fileURLToPath(new URL(rawInput)); }
      catch { throw new Error('Invalid file:// URL.'); }
    } else {
      filePath = path.resolve(rawInput);
    }
    const ext = path.extname(filePath).toLowerCase();
    if (!VIDEO_MIME[ext]) {
      throw new Error('Only supported local video files (.mp4, .webm, .mkv, etc.) can be played.');
    }
    let stat;
    try { stat = await fsp.lstat(filePath); }
    catch { throw new Error('Local video file was not found.'); }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error('Local path must point to a regular video file.');
    }
    const info = await probeLocalFile(filePath);
    return {
      mode: 'file',
      sourceUrl: rawInput,
      localPath: filePath,
      title: path.parse(filePath).name,
      duration: info.duration || 0,
      width: info.width || 0,
      height: info.height || 0,
      codec: info.codec || ext.slice(1).toUpperCase(),
      contentType: VIDEO_MIME[ext],
      isLive: false,
      host: 'Local file',
    };
  }

  async function sendLocalRange(req, res, file, type) {
    let stat;
    try { stat = await fsp.lstat(file); }
    catch { return json(res, 404, { error: 'Local video file no longer exists.' }); }
    if (stat.isSymbolicLink() || !stat.isFile()) return json(res, 404, { error: 'Local video file is unavailable.' });
    const { size } = stat;
    const etag = `"${size}-${Math.floor(stat.mtimeMs)}"`;
    const lastModified = stat.mtime.toUTCString();
    const ifNoneMatch = req.headers['if-none-match'];
    if (!req.headers.range && ['GET', 'HEAD'].includes(req.method) && ifNoneMatch &&
        ifNoneMatch.split(',').some(tag => tag.trim() === etag)) {
      res.writeHead(304, { 'Cache-Control': 'private, max-age=86400', 'ETag': etag, 'Last-Modified': lastModified });
      return res.end();
    }
    let start = 0;
    let end = size - 1;
    let status = 200;
    const ifRange = req.headers['if-range'];
    const rangeAllowed = !ifRange || ifRange === etag || ifRange === lastModified;
    if (req.headers.range && rangeAllowed) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2])) return invalidRange();
      if (match[1]) {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      } else {
        if (Number(match[2]) <= 0) return invalidRange();
        start = Math.max(0, size - Number(match[2]));
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return invalidRange();
      status = 206;
    }
    function invalidRange() {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
    }
    const headers = {
      'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': Math.max(0, end - start + 1),
      'Cache-Control': 'private, max-age=86400', 'ETag': etag, 'Last-Modified': lastModified,
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) return res.end();
    const stream = fs.createReadStream(file, { start, end, highWaterMark: 256 * 1024 });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  async function resolveRemoteRequest(req, res, local) {
    if (req.headers['x-stream-action'] !== 'resolve') return json(res, 403, { error: 'Use stream player controls.' });
    let body = '';
    for await (const chunk of req) {
      body += chunk.toString('utf8');
      if (Buffer.byteLength(body) > 16 * 1024) return json(res, 413, { error: 'URL request too large.' });
    }
    let payload;
    try { payload = JSON.parse(body); }
    catch { return json(res, 400, { error: 'Invalid stream request.' }); }
    const rawUrl = String(payload?.url || '').trim().replace(/^"(.*)"$/, '$1');
    if (!rawUrl || rawUrl.length > 4096) return json(res, 400, { error: 'Enter a valid video URL.' });
    const isLocalFile = /^file:\/\//i.test(rawUrl) || path.isAbsolute(rawUrl);
    if (isLocalFile && !local) {
      return json(res, 403, { error: 'Local file:// links can only be opened from this computer (localhost).' });
    }
    try {
      const resolved = isLocalFile
        ? await resolveLocalFile(rawUrl)
        : await (options.remoteResolver || resolveRemoteMedia)(rawUrl, {
          ytDlpBin: tool('yt-dlp'),
          lookup: options.lookup,
          skipDns: options.skipDns,
          assertSafeUrl: options.assertSafeRemoteUrl,
        });
      pruneRemoteStreams();
      const id = crypto.randomBytes(12).toString('hex');
      const entry = { ...resolved, id, createdAt: now() };
      remoteStreams.set(id, entry);
      const selected = entry.mode === 'file' ? { directPlayable: true, width: entry.width, height: entry.height, vcodec: entry.codec } : selectRemoteStreams(entry, 'original');
      log('STREAM', `Resolved (${entry.mode}): ${entry.title} | ${entry.host}`);
      return json(res, 200, {
        id,
        title: entry.title,
        duration: entry.duration || 0,
        width: entry.width || selected.width || 0,
        height: entry.height || selected.height || 0,
        codec: entry.codec || selected.vcodec || '',
        isLive: !!entry.isLive,
        directPlayable: !!selected.directPlayable,
        sourceUrl: entry.sourceUrl,
        host: entry.host,
      });
    } catch (error) {
      log('WARN', 'Stream resolve failed: ' + error.message);
      return json(res, 422, { error: error.message || 'Could not resolve video stream from this URL.' });
    }
  }

  async function proxyRemoteMedia(req, res, entry) {
    if (entry.mode === 'file') {
      return await sendLocalRange(req, res, entry.localPath, entry.contentType || 'video/mp4');
    }
    let selected;
    try { selected = selectRemoteStreams(entry, 'original'); }
    catch (error) { return json(res, 422, { error: error.message }); }
    if (!selected.directPlayable) return streamRemoteMedia(req, res, entry, 0, 'original');
    const upstreamHeaders = { ...selected.headers };
    if (req.headers.range) upstreamHeaders.Range = req.headers.range;
    if (req.headers['if-range']) upstreamHeaders['If-Range'] = req.headers['if-range'];
    let opened;
    try {
      opened = await openRemoteHttp(selected.videoUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        timeoutMs: 20000,
        lookup: options.lookup,
        skipDns: options.skipDns,
        assertSafeUrl: options.assertSafeRemoteUrl || assertSafeRemoteUrl,
      });
    } catch (error) {
      log('WARN', 'Stream proxy error: ' + error.message);
      return json(res, 502, { error: error.message || 'Could not connect to remote video.' });
    }
    const status = opened.res.statusCode || 200;
    const headers = {
      'Content-Type': opened.res.headers['content-type'] || entry.contentType || 'video/mp4',
      'Cache-Control': 'private, max-age=3600',
    };
    for (const key of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      if (opened.res.headers[key]) headers[key.replace(/\b\w/g, c => c.toUpperCase())] = opened.res.headers[key];
    }
    res.writeHead(status, headers);
    if (req.method === 'HEAD') { opened.res.resume(); return res.end(); }
    const buffer = new PassThrough({ highWaterMark: 8 * 1024 * 1024 });
    opened.res.on('error', () => { buffer.destroy(); res.destroy(); });
    buffer.on('error', () => res.destroy());
    res.on('close', () => { buffer.destroy(); opened.req.destroy(); opened.res.destroy(); });
    opened.res.pipe(buffer);
    buffer.pipe(res);
  }

  async function streamRemoteMedia(req, res, entry, start, quality = 'original') {
    if (entry.mode === 'file') {
      let stat;
      try { stat = await fsp.lstat(entry.localPath); }
      catch { return json(res, 404, { error: 'Local video file no longer exists.' }); }
      if (stat.isSymbolicLink() || !stat.isFile()) return json(res, 404, { error: 'Local video file is unavailable.' });
      const args = ['-hide_banner', '-loglevel', 'error', '-nostats', '-stats_period', '2', '-progress', 'pipe:2',
        '-probesize', '1000000', '-analyzeduration', '1500000'];
      if (start > 0) args.push('-ss', String(start));
      args.push('-i', entry.localPath, '-map', '0:v:0', '-map', '0:a:0?', '-sn');
      if (quality === 'original') {
        if (/^(avc1|h264)/i.test(entry.codec || '')) args.push('-c:v', 'copy');
        else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-g', '48', '-keyint_min', '48', '-crf', '22', '-threads', String(maxStreams === 1 ? 0 : 2), '-pix_fmt', 'yuv420p');
        args.push('-c:a', 'aac', '-b:a', '160k');
      } else {
        const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS['720'];
        args.push(
          '-vf', `scale=w=min(if(gte(iw\\,ih)\\,${preset.width}\\,${preset.height})\\,iw):h=min(if(gte(iw\\,ih)\\,${preset.height}\\,${preset.width})\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2`,
          '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-g', '48', '-keyint_min', '48',
          '-crf', preset.crf, '-maxrate', preset.maxrate, '-bufsize', preset.bufsize,
          '-threads', String(maxStreams === 1 ? 0 : 2), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', preset.audio
        );
      }
      args.push('-flush_packets', '1', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
      log('FFMPEG', `Stream (file): ${entry.title} | ${quality} | start=${formatMediaTime(start)}`);
      return runFfmpegStream(req, res, args, entry.title, start);
    }
    let selected;
    const safeCheck = options.assertSafeRemoteUrl || assertSafeRemoteUrl;
    try {
      selected = selectRemoteStreams(entry, quality);
      await safeCheck(selected.videoUrl, { lookup: options.lookup, skipDns: options.skipDns });
      if (selected.audioUrl) await safeCheck(selected.audioUrl, { lookup: options.lookup, skipDns: options.skipDns });
    } catch (error) {
      return json(res, 422, { error: error.message });
    }
    const headersArg = buildFfmpegHeaders(selected.headers);
    const addInput = url => {
      const part = ['-thread_queue_size', '1024', '-probesize', '1000000', '-analyzeduration', '1500000'];
      if (headersArg) part.push('-headers', headersArg);
      if (!selected.isHls) part.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5');
      if (start > 0 && !entry.isLive) part.push('-ss', String(start));
      part.push('-i', url);
      return part;
    };
    const args = ['-hide_banner', '-loglevel', 'error', '-nostats', '-stats_period', '2', '-progress', 'pipe:2', ...addInput(selected.videoUrl)];
    if (selected.audioUrl) args.push(...addInput(selected.audioUrl));
    args.push('-map', '0:v:0', '-map', selected.audioUrl ? '1:a:0?' : '0:a:0?', '-sn');
    if (quality === 'original') {
      if (/^(avc1|h264)/i.test(selected.vcodec || '')) args.push('-c:v', 'copy');
      else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-g', '48', '-keyint_min', '48', '-crf', '22', '-threads', String(maxStreams === 1 ? 0 : 2), '-pix_fmt', 'yuv420p');
      args.push('-c:a', 'aac', '-b:a', '160k');
    } else {
      const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS['720'];
      args.push(
        '-vf', `scale=w=min(if(gte(iw\\,ih)\\,${preset.width}\\,${preset.height})\\,iw):h=min(if(gte(iw\\,ih)\\,${preset.height}\\,${preset.width})\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-g', '48', '-keyint_min', '48',
        '-crf', preset.crf, '-maxrate', preset.maxrate, '-bufsize', preset.bufsize,
        '-threads', String(maxStreams === 1 ? 0 : 2), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', preset.audio
      );
    }
    args.push('-flush_packets', '1', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
    log('FFMPEG', `Stream: ${entry.title} | ${quality} | start=${formatMediaTime(start)}`);
    return runFfmpegStream(req, res, args, entry.title, entry.isLive ? 0 : start);
  }

  const corsOrigins = config.publicServer
    ? String(config.corsOrigin || 'https://nauman-rajput.github.io').split(',').map(s => s.trim()).filter(Boolean)
    : [];

  const handler = async (req, res) => {
    securityHeaders(res);
    logRequest(req, res);
    const reqOrigin = req.headers.origin || '';
    const reqReferer = req.headers.referer || '';
    const refererAllowed = config.publicServer && corsOrigins.some(origin => reqReferer === origin || reqReferer.startsWith(origin + '/'));
    const corsAllowed = config.publicServer && ((!!reqOrigin && corsOrigins.includes(reqOrigin)) || refererAllowed);
    if (corsAllowed) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin || corsOrigins.find(o => reqReferer.startsWith(o)) || corsOrigins[0]);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-STREAM-ACTION, X-STREAM-PIN, Range');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, X-ABR-Segment, X-ABR-Quality, X-ABR-Producer-Start, X-ABR-Has-Init, X-ABR-Mime, X-ABR-EOF');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return res.end();
      }
    }
    const isResolve = req.method === 'POST' && req.url === '/api/resolve';
    if (!['GET', 'HEAD'].includes(req.method) && !isResolve) {
      return json(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
    }
    const host = parseHost(req.headers.host);
    const validPublicHost = config.publicServer && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(req.headers.host || '');
    if ((!host && !validPublicHost) || (!config.publicServer && !host.local && (!config.lanAccess || !privateIPv4(host.name)))) {
      return json(res, 403, { error: 'Host rejected.' });
    }
    const ip = normalizeIP(req.socket.remoteAddress);
    const local = !config.publicServer && !!host?.local && loopback(ip);
    if (!config.publicServer && ((!config.lanAccess && !local) || (config.lanAccess && !loopback(ip) && !privateIPv4(ip)))) {
      return json(res, 403, { error: 'This connection is outside the permitted local network.' });
    }
    const allowedOrigins = config.publicServer
      ? [`http://${req.headers.host}`, `https://${req.headers.host}`, ...corsOrigins]
      : [`http://${req.headers.host}`];
    if (reqOrigin && !allowedOrigins.includes(reqOrigin)) return json(res, 403, { error: 'Origin rejected.' });
    if (req.headers['sec-fetch-site'] === 'cross-site' && !corsAllowed) return json(res, 403, { error: 'Cross-site access rejected.' });

    try {
      const url = new URL(req.url, 'http://' + req.headers.host);
      pruneAuthentication();
      if (!local && (!config.publicServer || config.lanAccess)) {
        if (!clients.has(ip)) { log('LAN', 'New client: ' + ip); clients.set(ip, now() + SESSION_MS); }
        if (url.pathname === '/auth') {
          if (req.method === 'HEAD') return json(res, 405, { error: 'Use GET to unlock.' });
          return unlock(req, res, ip);
        }
        if (!authenticated(req, ip)) {
          if (url.pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            return res.end(req.method === 'HEAD' ? undefined : pinPage());
          }
          return json(res, 401, { error: 'PIN required. Open the home page to unlock.', loginRequired: true });
        }
      }

      if (url.pathname === '/api/status') {
        return json(res, 200, { lanAccess: config.lanAccess, publicServer: config.publicServer, maxCompatibleStreams: maxStreams, abrSegmentDuration: abr.SEG_DURATION });
      }
      if (url.pathname === '/api/resolve') {
        if (!isResolve) return json(res, 405, { error: 'Use POST to resolve a stream URL.' });
        return await resolveRemoteRequest(req, res, local);
      }
      const abrMatch = /^\/api\/abr\/([a-f0-9]{24})\/segment$/.exec(url.pathname);
      if (abrMatch) {
        pruneRemoteStreams();
        const entry = remoteStreams.get(abrMatch[1]);
        if (!entry) return json(res, 404, { error: 'Stream link expired. Paste the link again to play.' });
        if (entry.isLive) return json(res, 400, { error: 'Live streams do not use segmented ABR.' });
        const quality = url.searchParams.get('q') || '720';
        const segIndex = Number(url.searchParams.get('seg') || 0);
        const sid = String(url.searchParams.get('sid') || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'default';
        const needInit = url.searchParams.get('init') === '1';
        if (!abr.QUALITY_ORDER.includes(quality)) return json(res, 400, { error: 'Invalid ABR quality.' });
        if (!Number.isInteger(segIndex) || segIndex < 0) return json(res, 400, { error: 'Invalid segment index.' });
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
          return res.end();
        }
        if (maxStreams === 1) {
          for (const child of children) {
            if (child.exitCode === null) { stoppingChildren.add(child); child.kill(); }
          }
        }
        const abortCtrl = new AbortController();
        res.on('close', () => abortCtrl.abort());
        try {
          const result = await abr.getSegment({
            sessionKey: `${ip}:${entry.id}:${sid}`,
            entry,
            quality,
            segIndex,
            needInit,
            signal: abortCtrl.signal,
          });
          if (res.destroyed || abortCtrl.signal.aborted) return;
          const headers = {
            'Content-Type': 'video/mp4',
            'Cache-Control': 'no-store',
            'X-ABR-Segment': String(result.segIndex),
            'X-ABR-Quality': result.quality,
            'X-ABR-Producer-Start': String(result.producerStart),
            'X-ABR-Has-Init': result.hasInit ? '1' : '0',
            'X-ABR-Mime': result.mime,
            'X-ABR-EOF': result.eof ? '1' : '0',
          };
          if (result.empty) {
            res.writeHead(204, headers);
            return res.end();
          }
          headers['Content-Length'] = result.data.length;
          res.writeHead(200, headers);
          return res.end(result.data);
        } catch (error) {
          if (error.name === 'AbortError' || res.destroyed) return;
          return json(res, 422, { error: error.message || 'Unable to generate ABR segment.' });
        }
      }
      const match = /^\/api\/(media|stream)\/([a-f0-9]{24})$/.exec(url.pathname);
      if (match) {
        pruneRemoteStreams();
        const entry = remoteStreams.get(match[2]);
        if (!entry) return json(res, 404, { error: 'Stream link expired. Paste the link again to play.' });
        if (match[1] === 'media') return await proxyRemoteMedia(req, res, entry);
        if (maxStreams === 1) abr.closeAll();
        const start = Number(url.searchParams.get('t') || 0);
        if (!Number.isFinite(start) || start < 0) return json(res, 400, { error: 'Invalid seek position.' });
        const quality = url.searchParams.get('q') || 'original';
        if (quality !== 'original' && !Object.hasOwn(QUALITY_PRESETS, quality)) return json(res, 400, { error: 'Invalid video quality.' });
        return await streamRemoteMedia(req, res, entry, start, quality);
      }

      const assets = {
        '/': ['index.html', 'text/html; charset=utf-8'],
        '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
        '/style.css': ['style.css', 'text/css; charset=utf-8'],
        '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
        '/logo.png': ['logo.png', 'image/png'],
      };
      const asset = assets[url.pathname];
      if (!asset) return json(res, 404, { error: 'Not found.' });
      return await sendAsset(req, res, path.join(publicRoot, asset[0]), asset[1]);
    } catch (error) {
      log('ERROR', error.message);
      if (!res.headersSent) json(res, error.code === 'ENOENT' ? 404 : 500, { error: 'Request failed. Check the terminal log.' });
      else res.destroy();
    }
  };

  const server = http.createServer(handler);
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.on('close', () => {
    abr.closeAll();
    for (const child of children) child.kill();
  });

  function start({ openBrowser = true } = {}) {
    return new Promise((resolve, reject) => {
      let port = config.port;
      let retries = 0;
      const address = (config.lanAccess || config.publicServer) ? '0.0.0.0' : '127.0.0.1';
      function onError(error) {
        if (error.code === 'EADDRINUSE' && retries++ < 10 && port > 0) {
          log('WARN', `Port ${port} is busy; trying ${port + 1}`);
          port = port < 65535 ? port + 1 : 0;
          server.listen(port, address);
        } else if (['EADDRINUSE', 'EACCES'].includes(error.code) && port !== 0) {
          log('WARN', 'Selecting an available port automatically');
          port = 0;
          server.listen(0, address);
        } else { server.removeListener('error', onError); reject(error); }
      }
      server.on('error', onError);
      server.once('listening', () => {
        server.removeListener('error', onError);
        const actualPort = server.address().port;
        const url = `http://localhost:${actualPort}`;
        log('SERVER', `Media Bridge — ${url} | LAN ${config.lanAccess ? 'on' : 'off'} | active slots ${maxStreams}`);
        if (config.lanAccess) {
          let interfaces = {};
          try { interfaces = (options.networkInterfaces || os.networkInterfaces)(); }
          catch { log('WARN', 'Cannot list network interfaces.'); }
          const lanLinks = getLanAddresses(interfaces);
          if (lanLinks.length) {
            for (const item of lanLinks) log('LAN', `http://${item.address}:${actualPort} (${item.name})`);
            log('LAN', 'On your phone: connect to the same Wi-Fi, open a LAN URL above, then enter your PIN.');
          } else {
            log('WARN', 'No active LAN/Wi-Fi IPv4 connection detected.');
            log('LAN', `Local URL only: ${url} — connect Wi-Fi/Ethernet for phone access.`);
          }
        }
        log('SERVER', 'Keep this window open. Press Ctrl+C to stop.');
        for (const name of ['ffmpeg', 'yt-dlp']) execFile(tool(name), [name === 'ffmpeg' ? '-version' : '--version'], { timeout: 10000, windowsHide: true }, (error, out) => {
          log(error ? 'WARN' : 'TOOLS', error ? `${name} unavailable: ${tool(name)}` : `${name}: ${String(out).trim().split('\n')[0]}`);
        });
        if (openBrowser) {
          if (process.platform === 'win32') spawn('explorer.exe', [url], { stdio: 'ignore' }).on('error', () => {});
          else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' }).on('error', () => {});
          else spawn('xdg-open', [url], { stdio: 'ignore' }).on('error', () => {});
        }
        resolve({ url, port: actualPort, address });
      });
      server.listen(port, address);
    });
  }

  return { server, handler, start, config, maxStreams, get activeStreams() { return activeStreams; } };
}

if (require.main === module) {
  try {
    const source = process.env.STREAM_CONFIG_PATH || (
      process.platform !== 'win32' && fs.existsSync(path.join(__dirname, 'config.linux.json'))
        ? path.join(__dirname, 'config.linux.json')
        : path.join(__dirname, 'config.json')
    );
    const config = fs.existsSync(source) ? JSON.parse(fs.readFileSync(source, 'utf8')) : {};
    if (process.env.PUBLIC_SERVER === '1') config.publicServer = true;
    if (process.env.CORS_ORIGIN) config.corsOrigin = process.env.CORS_ORIGIN;
    if (process.env.PORT) config.port = Number(process.env.PORT);
    createStreamServer(config).start({ openBrowser: !process.argv.includes('--no-open') }).catch(error => {
      console.error('[ERROR] ' + error.message);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error('[ERROR] ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = { createStreamServer, validateConfig, privateIPv4, parseHost, normalizeIP, getLanAddresses };
