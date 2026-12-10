'use strict';

// Remote URL validation, SSRF checks, yt-dlp (with impersonate + JS runtime) and HTML/embed extraction.
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const { execFile } = require('node:child_process');

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|ogv|mov|mkv|avi|wmv|flv|ts|m2ts|mpg|mpeg|3gp)(\?|$)/i;
const PLAYLIST_EXT_RE = /\.(m3u8|mpd)(\?|$)/i;
const AUDIO_EXT_RE = /\.(m4a|mp3|aac|opus|ogg|wav|flac)(\?|$)/i;
const SAFE_HEADER_NAMES = ['user-agent', 'referer', 'origin', 'cookie', 'accept-language'];
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IGNORED_IFRAME_RE = /doubleclick|googlesyndication|googletagmanager|google-analytics|recaptcha|hcaptcha|turnstile|cloudflare\.com\/cdn-cgi|facebook\.com\/plugins|platform\.twitter\.com\/widgets|addthis|sharethis|disqus/i;

function isBlockedIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedRemoteIP(ip) {
  const normalized = String(ip || '').toLowerCase().replace(/%.*$/, '');
  if (!normalized) return true;
  if (net.isIP(normalized) === 4) return isBlockedIPv4(normalized);
  if (net.isIP(normalized) !== 6) return true;
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) return isBlockedIPv4(normalized.slice(7));
  if (/^fe[89ab][0-9a-f]:/i.test(normalized) || /^fe[89ab][0-9a-f]$/i.test(normalized)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(normalized)) return true;
  return false;
}

async function assertSafeRemoteUrl(rawUrl, options = {}) {
  let parsed;
  try { parsed = new URL(String(rawUrl || '').trim()); }
  catch { throw new Error('Enter a valid http:// or https:// video URL.'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not supported.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Local or private network URLs cannot be streamed.');
  }
  if (net.isIP(host)) {
    if (isBlockedRemoteIP(host)) throw new Error('Local or private network URLs cannot be streamed.');
    return parsed;
  }
  if (options.skipDns) return parsed;
  const lookup = options.lookup || ((hostname, opts) => dns.promises.lookup(hostname, opts));
  let records;
  try { records = await lookup(host, { all: true }); }
  catch { throw new Error('Could not resolve that website address.'); }
  if (!Array.isArray(records) || !records.length) {
    throw new Error('Could not resolve that website address.');
  }
  for (const record of records) {
    if (isBlockedRemoteIP(record.address)) {
      throw new Error('Local or private network URLs cannot be streamed.');
    }
  }
  return parsed;
}

function sanitizeHeaders(input = {}) {
  const output = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (!SAFE_HEADER_NAMES.includes(key.toLowerCase())) continue;
    const clean = String(value || '').replace(/[\r\n\0]+/g, ' ').trim();
    if (clean) output[key] = clean;
  }
  return output;
}

function buildFfmpegHeaders(headers = {}) {
  const safe = sanitizeHeaders(headers);
  return Object.entries(safe).map(([key, value]) => `${key}: ${value}\r\n`).join('');
}

async function openRemoteHttp(rawUrl, { method = 'GET', headers = {}, maxRedirects = 6, timeoutMs = 15000, lookup, skipDns, assertSafeUrl = assertSafeRemoteUrl } = {}) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = await assertSafeUrl(currentUrl, { lookup, skipDns });
    const client = parsed.protocol === 'https:' ? https : http;
    const result = await new Promise((resolve, reject) => {
      const req = client.request(parsed, {
        method,
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': '*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          ...sanitizeHeaders(headers),
          ...(headers.Range ? { Range: headers.Range } : {}),
          ...(headers['If-Range'] ? { 'If-Range': headers['If-Range'] } : {}),
        },
        timeout: timeoutMs,
      }, res => resolve({ req, res, url: parsed.toString() }));
      req.on('timeout', () => { req.destroy(new Error('Remote server timed out.')); });
      req.on('error', reject);
      req.end();
    });
    const status = result.res.statusCode || 0;
    const location = result.res.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      result.res.resume();
      if (hop === maxRedirects) throw new Error('Too many redirects from remote URL.');
      currentUrl = new URL(location, result.url).toString();
      continue;
    }
    return result;
  }
  throw new Error('Too many redirects from remote URL.');
}

async function readTextLimited(stream, maxBytes = 1536 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > maxBytes) {
      chunks.push(chunk.subarray(0, Math.max(0, maxBytes - (total - chunk.length))));
      break;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function decodeHtmlAttr(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\\//g, '/')
    .replace(/\\u002[fF]/g, '/')
    .replace(/\\u0026/g, '&')
    .trim();
}

function resolveCandidateUrl(raw, baseUrl) {
  const clean = decodeHtmlAttr(raw);
  if (!clean || clean.startsWith('blob:') || clean.startsWith('data:') || clean.startsWith('javascript:')) return null;
  try {
    const resolved = new URL(clean, baseUrl);
    return ['http:', 'https:'].includes(resolved.protocol) ? resolved.toString() : null;
  } catch {
    return null;
  }
}

function extractHtmlMediaCandidates(html, baseUrl) {
  const candidates = [];
  const add = (raw, kind) => {
    const url = resolveCandidateUrl(raw, baseUrl);
    if (url && !candidates.some(c => c.url === url)) candidates.push({ url, kind });
  };

  const directPatterns = [
    /<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url|:url)?["']/gi,
    /<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/gi,
    /<video[^>]+(?:src|data-src)=["']([^"']+)["']/gi,
    /<source[^>]+(?:src|data-src)=["']([^"']+)["']/gi,
    /"(?:contentUrl|hlsUrl|streamUrl|videoUrl|mp4Url)"\s*:\s*"([^"]+)"/gi,
    /(?:["']?(?:src|data-src|file|url|hls|dash|mp4)["']?)\s*[:=]\s*["']((?:https?:)?\\?\/\\?\/[^"'\s]+\.(?:mp4|m4v|webm|m3u8|mpd)(?:[^"'\s]*)?)["']/gi,
    /(https?:\\?\/\\?\/[^"'\s<>]+\.(?:m3u8|mp4|webm|mpd)(?:\?[^"'\s<>]*)?)/gi,
  ];
  for (const pattern of directPatterns) {
    let match;
    while ((match = pattern.exec(html)) !== null) add(match[1], 'media');
  }

  const embedPatterns = [
    /"embedUrl"\s*:\s*"([^"]+)"/gi,
    /<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/gi,
  ];
  for (const pattern of embedPatterns) {
    let match;
    while ((match = pattern.exec(html)) !== null) {
      const url = resolveCandidateUrl(match[1], baseUrl);
      if (url && !IGNORED_IFRAME_RE.test(url)) add(url, 'embed');
    }
  }
  return candidates;
}

function extractHtmlVideoCandidate(html, baseUrl) {
  return extractHtmlMediaCandidates(html, baseUrl)[0]?.url || null;
}

function titleFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const base = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    const clean = base.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim();
    return clean || parsed.hostname;
  } catch {
    return 'Online Video';
  }
}

function isProgressiveFormat(format) {
  const protocol = String(format.protocol || '').toLowerCase();
  if (protocol.includes('m3u8') || protocol.includes('dash') || protocol === 'mhtml') return false;
  if (PLAYLIST_EXT_RE.test(format.url || '')) return false;
  return true;
}

function codecRank(vcodec) {
  const value = String(vcodec || '').toLowerCase();
  if (value.startsWith('avc1') || value.includes('h264')) return 3;
  if (value.startsWith('vp9') || value.startsWith('vp09')) return 2;
  if (value.startsWith('av01') || value.includes('av1')) return 1;
  return 0;
}

function audioRank(acodec) {
  const value = String(acodec || '').toLowerCase();
  if (value.startsWith('mp4a') || value.includes('aac')) return 3;
  if (value.includes('opus')) return 2;
  if (value.includes('mp3') || value.includes('vorbis')) return 1;
  return 0;
}

function pickBestAudio(audioList) {
  if (!audioList.length) return null;
  const progressive = audioList.filter(isProgressiveFormat);
  const pool = progressive.length ? progressive : audioList;
  return [...pool].sort((a, b) => {
    const dp = Number(isProgressiveFormat(b)) - Number(isProgressiveFormat(a));
    if (dp !== 0) return dp;
    const ac = audioRank(b.acodec) - audioRank(a.acodec);
    if (ac !== 0) return ac;
    return (Number(b.abr || b.tbr) || 0) - (Number(a.abr || a.tbr) || 0);
  })[0];
}

function selectRemoteStreams(entry, quality = 'original') {
  if (entry.mode === 'direct') {
    return {
      directPlayable: quality === 'original',
      videoUrl: entry.directUrl,
      audioUrl: null,
      headers: entry.headers || {},
      vcodec: entry.codec || '',
      acodec: '',
      isHls: false,
      width: entry.width || 0,
      height: entry.height || 0,
    };
  }
  if (entry.mode === 'hls') {
    return {
      directPlayable: false,
      videoUrl: entry.directUrl,
      audioUrl: null,
      headers: entry.headers || {},
      vcodec: entry.codec || '',
      acodec: '',
      isHls: true,
      width: entry.width || 0,
      height: entry.height || 0,
    };
  }

  const formats = (entry.formats || []).filter(f =>
    f && /^https?:/i.test(f.url || '') && f.ext !== 'mhtml' && f.protocol !== 'mhtml' &&
    !(f.vcodec === 'none' && f.acodec === 'none')
  );
  const audioOnly = formats.filter(f =>
    f.vcodec === 'none' && ((f.acodec && f.acodec !== 'none') || AUDIO_EXT_RE.test(f.url))
  );
  const videoOnly = formats.filter(f =>
    f.vcodec && f.vcodec !== 'none' && f.acodec === 'none'
  );
  // Generic yt-dlp extractors often omit vcodec/acodec; treat unknown-codec video URLs as muxed.
  const muxed = formats.filter(f =>
    f.vcodec !== 'none' && f.acodec !== 'none' && !AUDIO_EXT_RE.test(f.url) &&
    !audioOnly.includes(f) && !videoOnly.includes(f)
  );
  const bestAudio = pickBestAudio(audioOnly);

  const effectiveResolution = f => {
    const w = Number(f.width) || 0;
    const h = Number(f.height) || 0;
    return w > 0 && h > 0 ? Math.min(w, h) : h;
  };
  const sortBestVideo = list => [...list].sort((a, b) => {
    const dh = effectiveResolution(b) - effectiveResolution(a);
    if (dh !== 0) return dh;
    const dp = Number(isProgressiveFormat(b)) - Number(isProgressiveFormat(a));
    if (dp !== 0) return dp;
    const dc = codecRank(b.vcodec) - codecRank(a.vcodec);
    if (dc !== 0) return dc;
    return (Number(b.tbr) || 0) - (Number(a.tbr) || 0);
  });

  const allCandidates = [...muxed, ...(bestAudio ? videoOnly : [])];
  const progressiveCandidates = allCandidates.filter(isProgressiveFormat);
  const preferredPool = progressiveCandidates.length ? progressiveCandidates : allCandidates;

  if (quality === 'original') {
    const progressiveMuxed = sortBestVideo(muxed.filter(isProgressiveFormat));
    const allVideos = sortBestVideo(preferredPool);
    const topVideo = allVideos[0];
    const topMuxed = progressiveMuxed[0];
    if (topMuxed && (!topVideo || effectiveResolution(topMuxed) >= effectiveResolution(topVideo))) {
      return {
        directPlayable: true,
        videoUrl: topMuxed.url,
        audioUrl: null,
        headers: topMuxed.http_headers || entry.headers || {},
        vcodec: topMuxed.vcodec || '',
        acodec: topMuxed.acodec || '',
        isHls: false,
        width: topMuxed.width || 0,
        height: topMuxed.height || 0,
      };
    }
    if (topVideo) {
      const needsAudio = topVideo.acodec === 'none' && bestAudio;
      return {
        directPlayable: false,
        videoUrl: topVideo.url,
        audioUrl: needsAudio ? bestAudio.url : null,
        headers: topVideo.http_headers || entry.headers || {},
        vcodec: topVideo.vcodec || '',
        acodec: (needsAudio ? bestAudio.acodec : topVideo.acodec) || '',
        isHls: !isProgressiveFormat(topVideo),
        width: topVideo.width || 0,
        height: topVideo.height || 0,
      };
    }
  }

  const targetHeight = Number(quality) || 720;
  const underCap = sortBestVideo(preferredPool.filter(f => effectiveResolution(f) > 0 && effectiveResolution(f) <= targetHeight));
  const fallbackSmallest = [...preferredPool].sort((a, b) => (effectiveResolution(a) || 99999) - (effectiveResolution(b) || 99999));
  const chosen = underCap[0] || fallbackSmallest[0];
  if (!chosen) throw new Error('No playable video format was found at this URL.');
  const needsAudio = chosen.acodec === 'none' && bestAudio;
  return {
    directPlayable: false,
    videoUrl: chosen.url,
    audioUrl: needsAudio ? bestAudio.url : null,
    headers: chosen.http_headers || entry.headers || {},
    vcodec: chosen.vcodec || '',
    acodec: (needsAudio ? bestAudio.acodec : chosen.acodec) || '',
    isHls: !isProgressiveFormat(chosen),
    width: chosen.width || 0,
    height: chosen.height || 0,
  };
}

function execYtDlpOnce(ytDlpBin, url, extraArgs = []) {
  return new Promise((resolve, reject) => {
    execFile(ytDlpBin, [
      '--no-playlist',
      '--playlist-items', '1',
      '--dump-single-json',
      '--no-warnings',
      '--no-update',
      '--js-runtimes', 'node:' + process.execPath,
      '--socket-timeout', '15',
      ...extraArgs,
      url,
    ], { timeout: 35000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        const detail = String(stderr || error.message || '').trim().split('\n').pop();
        return reject(new Error(detail || 'Could not extract video from this URL.'));
      }
      try {
        let data = JSON.parse(stdout);
        if (data && Array.isArray(data.entries) && data.entries.length) data = data.entries[0];
        if (!data || (!Array.isArray(data.formats) && !data.url)) {
          return reject(new Error('No playable streams returned by extractor.'));
        }
        resolve(data);
      } catch {
        reject(new Error('Could not parse video details from this URL.'));
      }
    });
  });
}

async function runYtDlpJson(ytDlpBin, url, referer) {
  const baseArgs = referer ? ['--referer', referer] : [];
  try {
    return await execYtDlpOnce(ytDlpBin, url, baseArgs);
  } catch (firstError) {
    // Retry with browser TLS/header impersonation for sites that block standard HTTP clients.
    try {
      return await execYtDlpOnce(ytDlpBin, url, [...baseArgs, '--impersonate', 'Chrome']);
    } catch {
      throw firstError;
    }
  }
}

async function probeDirectOrPlaylist(rawUrl, options = {}) {
  let opened;
  try {
    opened = await openRemoteHttp(rawUrl, { method: 'HEAD', headers: options.headers, timeoutMs: 8000, lookup: options.lookup, skipDns: options.skipDns, assertSafeUrl: options.assertSafeUrl });
    opened.res.resume();
    if ([403, 405, 501].includes(opened.res.statusCode)) {
      opened = await openRemoteHttp(rawUrl, { method: 'GET', headers: { ...(options.headers || {}), Range: 'bytes=0-0' }, timeoutMs: 8000, lookup: options.lookup, skipDns: options.skipDns, assertSafeUrl: options.assertSafeUrl });
      opened.res.resume();
    }
  } catch {
    return null;
  }

  const finalUrl = opened.url;
  const status = opened.res.statusCode || 0;
  if (status < 200 || status >= 400) return null;
  const contentType = String(opened.res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType.includes('mpegurl') || contentType.includes('dash+xml') || PLAYLIST_EXT_RE.test(finalUrl)) {
    return {
      mode: 'hls',
      sourceUrl: rawUrl,
      directUrl: finalUrl,
      title: titleFromUrl(finalUrl),
      duration: 0,
      width: 0,
      height: 0,
      codec: 'hls',
      isLive: true,
      headers: sanitizeHeaders(options.headers),
      host: new URL(finalUrl).hostname,
    };
  }
  if (contentType.startsWith('video/') || (contentType === 'application/octet-stream' && VIDEO_EXT_RE.test(finalUrl)) || (!contentType && VIDEO_EXT_RE.test(finalUrl))) {
    return {
      mode: 'direct',
      sourceUrl: rawUrl,
      directUrl: finalUrl,
      title: titleFromUrl(finalUrl),
      duration: 0,
      width: 0,
      height: 0,
      codec: contentType.replace('video/', '').toUpperCase() || 'VIDEO',
      contentType: contentType.startsWith('video/') ? contentType : 'video/mp4',
      isLive: false,
      headers: sanitizeHeaders(options.headers),
      host: new URL(finalUrl).hostname,
    };
  }
  return { htmlUrl: finalUrl, contentType };
}

function buildExtractorEntry(info, sourceUrl, pageUrl) {
  const formats = Array.isArray(info.formats) && info.formats.length
    ? info.formats
    : (info.url ? [{ url: info.url, ext: info.ext, vcodec: info.vcodec, acodec: info.acodec, width: info.width, height: info.height, protocol: info.protocol, http_headers: info.http_headers }] : []);
  if (!formats.length) return null;
  const entry = {
    mode: 'extractor',
    sourceUrl,
    title: info.title || titleFromUrl(pageUrl),
    duration: Number(info.duration) || 0,
    width: Number(info.width) || 0,
    height: Number(info.height) || 0,
    codec: info.vcodec || '',
    isLive: !!info.is_live,
    headers: sanitizeHeaders(info.http_headers),
    formats: formats.map(f => ({
      url: f.url,
      ext: f.ext,
      vcodec: f.vcodec,
      acodec: f.acodec,
      width: Number(f.width) || 0,
      height: Number(f.height) || 0,
      tbr: Number(f.tbr) || 0,
      abr: Number(f.abr) || 0,
      protocol: f.protocol,
      http_headers: sanitizeHeaders(f.http_headers || info.http_headers),
    })),
    host: new URL(pageUrl).hostname,
  };
  const picked = selectRemoteStreams(entry, 'original');
  entry.width = entry.width || picked.width;
  entry.height = entry.height || picked.height;
  entry.codec = entry.codec || picked.vcodec;
  return entry;
}

async function resolveRemoteMedia(rawUrl, options = {}, depth = 0) {
  const safeCheck = options.assertSafeUrl || assertSafeRemoteUrl;
  const parsed = await safeCheck(rawUrl, options);
  const normalizedUrl = parsed.toString();
  const probed = await probeDirectOrPlaylist(normalizedUrl, options);
  if (probed && (probed.mode === 'direct' || probed.mode === 'hls')) {
    return probed;
  }

  let ytError = null;
  if (options.ytDlpBin) {
    try {
      const info = await runYtDlpJson(options.ytDlpBin, normalizedUrl, options.headers?.Referer);
      const entry = buildExtractorEntry(info, normalizedUrl, probed?.htmlUrl || normalizedUrl);
      if (entry) return entry;
    } catch (error) {
      ytError = error;
    }
  }

  // Fallback: inspect HTML for <video>, <source>, og:video, JSON-LD, script URLs, or embed <iframe>.
  try {
    const page = await openRemoteHttp(normalizedUrl, { method: 'GET', headers: options.headers, timeoutMs: 12000, lookup: options.lookup, skipDns: options.skipDns, assertSafeUrl: options.assertSafeUrl });
    const ct = String(page.res.headers['content-type'] || '').toLowerCase();
    if (ct.includes('html') || ct.includes('text/') || !ct) {
      const html = await readTextLimited(page.res, 1536 * 1024);
      const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
      const pageTitle = titleMatch?.[1] ? decodeHtmlAttr(titleMatch[1]).slice(0, 140) : '';
      const candidates = extractHtmlMediaCandidates(html, page.url);
      for (const candidate of candidates.slice(0, 8)) {
        const found = await probeDirectOrPlaylist(candidate.url, { ...options, headers: { Referer: page.url } });
        if (found && (found.mode === 'direct' || found.mode === 'hls')) {
          if (pageTitle) found.title = pageTitle;
          found.sourceUrl = normalizedUrl;
          return found;
        }
        if (depth < 1 && (candidate.kind === 'embed' || found?.htmlUrl)) {
          try {
            const nested = await resolveRemoteMedia(candidate.url, { ...options, headers: { Referer: page.url } }, depth + 1);
            if (nested) {
              if (pageTitle && (nested.mode === 'direct' || nested.mode === 'hls' || !nested.title || nested.title === nested.host)) nested.title = pageTitle;
              nested.sourceUrl = normalizedUrl;
              return nested;
            }
          } catch { /* Try next candidate. */ }
        }
      }
    } else {
      page.res.resume();
    }
  } catch { /* Fall through to final error. */ }

  throw new Error(ytError?.message || 'No playable video stream was found at this URL.');
}

module.exports = {
  isBlockedRemoteIP,
  assertSafeRemoteUrl,
  sanitizeHeaders,
  buildFfmpegHeaders,
  openRemoteHttp,
  extractHtmlMediaCandidates,
  extractHtmlVideoCandidate,
  selectRemoteStreams,
  resolveRemoteMedia,
};
