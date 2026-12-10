'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createStreamServer, validateConfig, privateIPv4 } = require('../server');
const {
  isBlockedRemoteIP,
  assertSafeRemoteUrl,
  extractHtmlMediaCandidates,
  extractHtmlVideoCandidate,
  selectRemoteStreams,
  resolveRemoteMedia,
} = require('../remote-stream');

let tmpDir;
const apps = [];

before(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'stream-test-'));
});

after(async () => {
  for (const app of apps) {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
  }
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('configuration and LAN PIN validation', () => {
  assert(privateIPv4('192.168.1.5'));
  assert(!privateIPv4('8.8.8.8'));
  assert.throws(() => validateConfig({ lanAccess: true, lanPin: '' }), /LAN refused/);
  const app = createStreamServer({ port: 0, logRequests: false, lanAccess: true, lanPin: '2468', maxCompatibleStreams: 4 });
  apps.push(app);
  assert.equal(app.maxStreams, 4);
});

test('SSRF protection blocks private, loopback, link-local and invalid URLs', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1']) {
    assert.equal(isBlockedRemoteIP(ip), true);
  }
  for (const bad of ['file:///etc/passwd', 'ftp://example.com/a.mp4', 'http://localhost:8010/a.mp4', 'http://user:pass@example.com/a.mp4']) {
    await assert.rejects(() => assertSafeRemoteUrl(bad, { skipDns: true }));
  }
  await assert.rejects(() => assertSafeRemoteUrl('https://rebind.example/v.mp4', {
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
  }));
});

test('HTML extraction and yt-dlp format selection handle muxed, separate and quality presets', () => {
  const html = '<html><head><meta property="og:video:url" content="https://cdn.example.org/watch.mp4?token=1&amp;hd=1"></head></html>';
  assert.equal(extractHtmlVideoCandidate(html, 'https://example.org/post'), 'https://cdn.example.org/watch.mp4?token=1&hd=1');
  const entry = {
    mode: 'extractor',
    formats: [
      { url: 'https://cdn.example.org/360.mp4', vcodec: 'avc1.42', acodec: 'mp4a.40', height: 360, width: 640, tbr: 500, protocol: 'https' },
      { url: 'https://cdn.example.org/480.mp4', vcodec: 'avc1.4d', acodec: 'none', height: 480, width: 854, tbr: 900, protocol: 'https' },
      { url: 'https://cdn.example.org/1080.mp4', vcodec: 'avc1.64', acodec: 'none', height: 1080, width: 1920, tbr: 3200, protocol: 'https' },
      { url: 'https://cdn.example.org/audio.m4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, protocol: 'https' },
    ],
  };
  assert.equal(selectRemoteStreams(entry, 'original').height, 1080);
  assert.equal(selectRemoteStreams(entry, '480').height, 480);
  assert.equal(selectRemoteStreams(entry, '360').audioUrl, null);

  // Generic extractors often omit vcodec/acodec; ensure those formats remain playable.
  const genericEntry = {
    mode: 'extractor',
    formats: [{ url: 'https://cdn.example.org/generic.mp4', protocol: 'https', height: 720 }],
  };
  const gen = selectRemoteStreams(genericEntry, 'original');
  assert.equal(gen.directPlayable, true);
  assert.equal(gen.videoUrl, 'https://cdn.example.org/generic.mp4');

  // Prefer direct HTTPS streams over m3u8_native manifests (including vertical Shorts).
  const ytShortEntry = {
    mode: 'extractor',
    formats: [
      { url: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/index.m3u8', vcodec: 'none', acodec: 'mp4a.40.2', protocol: 'm3u8_native' },
      { url: 'https://rr4.googlevideo.com/videoplayback?itag=140', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, protocol: 'https' },
      { url: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/230/index.m3u8', vcodec: 'avc1.4d', acodec: 'none', width: 360, height: 640, protocol: 'm3u8_native' },
      { url: 'https://rr4.googlevideo.com/videoplayback?itag=134', vcodec: 'avc1.4d', acodec: 'none', width: 360, height: 640, protocol: 'https' },
      { url: 'https://rr4.googlevideo.com/videoplayback?itag=298', vcodec: 'avc1.4d', acodec: 'none', width: 720, height: 1280, protocol: 'https' },
    ],
  };
  const yt720 = selectRemoteStreams(ytShortEntry, '720');
  assert.equal(yt720.isHls, false);
  assert.equal(yt720.videoUrl, 'https://rr4.googlevideo.com/videoplayback?itag=298');
  assert.equal(yt720.audioUrl, 'https://rr4.googlevideo.com/videoplayback?itag=140');

  // Escaped script URLs and embed iframes are extracted while ad/captcha iframes are skipped.
  const richHtml = `
    <html><body>
      <iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>
      <script>var cfg = {"file":"https:\\/\\/cdn.example.org\\/hls\\/master.m3u8?k=1"};</script>
      <iframe src="/embed/video-123"></iframe>
    </body></html>`;
  const candidates = extractHtmlMediaCandidates(richHtml, 'https://open.example.org/watch/1');
  assert.equal(candidates[0].url, 'https://cdn.example.org/hls/master.m3u8?k=1');
  assert.equal(candidates[0].kind, 'media');
  assert.equal(candidates[1].url, 'https://open.example.org/embed/video-123');
  assert.equal(candidates[1].kind, 'embed');
});

test('nested iframe embed resolution follows embed page to direct video', async () => {
  const site = http.createServer((req, res) => {
    if (req.url === '/watch') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><head><title>Open Site Video</title></head><body><iframe src="/embed"></iframe></body></html>');
    }
    if (req.url === '/embed') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><body><video src="/media/clip.mp4"></video></body></html>');
    }
    if (req.url === '/media/clip.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '5' });
      return res.end(req.method === 'HEAD' ? undefined : 'video');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const p = site.address().port;
  try {
    const resolved = await resolveRemoteMedia(`http://127.0.0.1:${p}/watch`, {
      assertSafeUrl: async raw => new URL(raw),
    });
    assert.equal(resolved.mode, 'direct');
    assert.equal(resolved.title, 'Open Site Video');
    assert.equal(resolved.directUrl, `http://127.0.0.1:${p}/media/clip.mp4`);
  } finally {
    site.closeAllConnections();
    await new Promise(resolve => site.close(resolve));
  }
});

test('resolve, LAN PIN auth, byte-range proxy and FFmpeg quality streaming work end-to-end', async t => {
  const toolsDir = 'D:\\You Tube downladed Videos\\ffmpeg';
  const ffmpeg = path.join(toolsDir, 'ffmpeg.exe');
  const ffprobe = path.join(toolsDir, 'ffprobe.exe');
  let hasFfmpeg = false;
  try { execFileSync(ffmpeg, ['-version'], { stdio: 'pipe' }); hasFfmpeg = true; } catch {}

  const mp4File = path.join(tmpDir, 'remote-sample.mp4');
  if (hasFfmpeg) {
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=12',
      '-f', 'lavfi', '-i', 'sine=frequency=440',
      '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4File,
    ], { timeout: 20000 });
  }
  const upstreamBytes = hasFfmpeg ? await fsp.readFile(mp4File) : Buffer.from('0123456789abcdef');
  const upstream = http.createServer((req, res) => {
    if (req.headers.range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), upstreamBytes.length - 1) : upstreamBytes.length - 1;
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${upstreamBytes.length}`,
        'Content-Length': end - start + 1,
      });
      return res.end(upstreamBytes.subarray(start, end + 1));
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': upstreamBytes.length });
    res.end(upstreamBytes);
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upPort = upstream.address().port;

  const app = createStreamServer({
    toolsFolder: toolsDir,
    port: 0,
    logRequests: false,
    lanAccess: true,
    lanPin: '2468',
  }, {
    log: () => {},
    assertSafeRemoteUrl: async raw => new URL(raw),
    remoteResolver: async rawUrl => ({
      mode: 'direct',
      sourceUrl: rawUrl,
      directUrl: `http://127.0.0.1:${upPort}/video.mp4`,
      title: 'Sample Stream',
      duration: 2,
      width: 1280,
      height: 720,
      codec: 'h264',
      contentType: 'video/mp4',
      isLive: false,
      headers: {},
      host: 'cdn.example.org',
    }),
  });
  apps.push(app);
  const { port } = await app.start({ openBrowser: false });
  const lanHost = '192.168.1.10:' + port;

  const call = (method, p, headers = {}, body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  try {
    assert.equal((await call('GET', '/api/status', { Host: lanHost })).status, 401);
    const login = await call('GET', '/auth', { Host: lanHost, 'X-STREAM-PIN': '2468' });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];

    const res = await call('POST', '/api/resolve', {
      Host: lanHost, Cookie: cookie, 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve',
    }, JSON.stringify({ url: 'https://cdn.example.org/video.mp4' }));
    assert.equal(res.status, 200);
    const meta = JSON.parse(res.body.toString());
    assert.equal(meta.title, 'Sample Stream');

    const ranged = await call('GET', '/api/media/' + meta.id, { Host: lanHost, Cookie: cookie, Range: 'bytes=0-9' });
    assert.equal(ranged.status, 206);
    assert.deepEqual(ranged.body, upstreamBytes.subarray(0, 10));

    if (!hasFfmpeg) return t.skip('FFmpeg not installed');
    const transcoded = await call('GET', `/api/stream/${meta.id}?t=0&q=480`, { Host: lanHost, Cookie: cookie });
    assert.equal(transcoded.status, 200);
    const outFile = path.join(tmpDir, 'out-480.mp4');
    await fsp.writeFile(outFile, transcoded.body);
    const info = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', outFile], { encoding: 'utf8' }));
    assert.equal(info.streams.find(s => s.codec_type === 'video').height, 480);
  } finally {
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
});

test('local file:/// URLs work on localhost with encoded Unicode names and stay blocked on LAN', async t => {
  const { pathToFileURL } = require('node:url');
  const toolsDir = 'D:\\You Tube downladed Videos\\ffmpeg';
  const ffmpeg = path.join(toolsDir, 'ffmpeg.exe');
  const ffprobe = path.join(toolsDir, 'ffprobe.exe');
  let hasFfmpeg = false;
  try { execFileSync(ffmpeg, ['-version'], { stdio: 'pipe' }); hasFfmpeg = true; } catch {}

  const localVideo = path.join(tmpDir, 'Jundullah ।। Test & [Clip].webm');
  if (hasFfmpeg) {
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=12',
      '-t', '2', '-c:v', 'libvpx', localVideo,
    ], { timeout: 20000 });
  } else {
    await fsp.writeFile(localVideo, Buffer.from('0123456789abcdef'));
  }
  const secretTxt = path.join(tmpDir, 'secret.txt');
  await fsp.writeFile(secretTxt, 'private');

  const app = createStreamServer({
    toolsFolder: toolsDir,
    port: 0,
    logRequests: false,
    lanAccess: true,
    lanPin: '2468',
  }, { log: () => {} });
  apps.push(app);
  const { port } = await app.start({ openBrowser: false });

  const call = (method, p, headers = {}, body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  const fileUrl = pathToFileURL(localVideo).href;
  const localHeaders = { Host: 'localhost:' + port, 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve' };

  // Localhost resolves encoded Unicode file:/// URL.
  const ok = await call('POST', '/api/resolve', localHeaders, JSON.stringify({ url: fileUrl }));
  assert.equal(ok.status, 200);
  const meta = JSON.parse(ok.body.toString());
  assert.equal(meta.host, 'Local file');
  assert.equal(meta.directPlayable, true);

  // Non-video file is rejected.
  const badExt = await call('POST', '/api/resolve', localHeaders, JSON.stringify({ url: pathToFileURL(secretTxt).href }));
  assert.equal(badExt.status, 422);

  // LAN client cannot open local file:// URLs.
  const lanHost = '192.168.1.10:' + port;
  const login = await call('GET', '/auth', { Host: lanHost, 'X-STREAM-PIN': '2468' });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const lanBlocked = await call('POST', '/api/resolve', {
    Host: lanHost, Cookie: cookie, 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve',
  }, JSON.stringify({ url: fileUrl }));
  assert.equal(lanBlocked.status, 403);

  // Range request on local file works.
  const raw = await fsp.readFile(localVideo);
  const ranged = await call('GET', '/api/media/' + meta.id, { Host: 'localhost:' + port, Range: 'bytes=0-7' });
  assert.equal(ranged.status, 206);
  assert.deepEqual(ranged.body, raw.subarray(0, 8));

  if (!hasFfmpeg) return t.skip('FFmpeg not installed');
  const scaled = await call('GET', `/api/stream/${meta.id}?t=0&q=360`, { Host: 'localhost:' + port });
  assert.equal(scaled.status, 200);
  const outFile = path.join(tmpDir, 'local-360.mp4');
  await fsp.writeFile(outFile, scaled.body);
  const info = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', outFile], { encoding: 'utf8' }));
  assert.equal(info.streams.find(s => s.codec_type === 'video').height, 360);
});

test('ABR segmented streaming aligns init/media boxes, switches qualities mid-playback and returns EOF cleanly', async t => {
  const { pathToFileURL } = require('node:url');
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'stream-abr-'));
  t.after(() => fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

  const toolsDir = path.join(tmpDir, 'tools');
  await fsp.mkdir(toolsDir);
  const ffmpeg = 'D:\\You Tube downladed Videos\\ffmpeg\\ffmpeg.exe';
  const ffprobe = 'D:\\You Tube downladed Videos\\ffmpeg\\ffprobe.exe';
  const hasFfmpeg = fs.existsSync(ffmpeg) && fs.existsSync(ffprobe);
  if (!hasFfmpeg) return t.skip('FFmpeg not installed');
  await fsp.copyFile(ffmpeg, path.join(toolsDir, 'ffmpeg.exe'));
  await fsp.copyFile(ffprobe, path.join(toolsDir, 'ffprobe.exe'));

  const srcVideo = path.join(tmpDir, 'sample-abr.mp4');
  execFileSync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', srcVideo,
  ], { stdio: 'ignore' });

  const app = createStreamServer({
    toolsFolder: toolsDir,
    port: 0,
    logRequests: false,
    lanAccess: false,
  }, { log: () => {} });
  apps.push(app);
  const { port } = await app.start({ openBrowser: false });

  const call = (method, p, headers = {}, body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  const resolved = await call('POST', '/api/resolve', {
    Host: 'localhost:' + port, 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve',
  }, JSON.stringify({ url: pathToFileURL(srcVideo).href }));
  assert.equal(resolved.status, 200);
  const meta = JSON.parse(resolved.body.toString());

  // Segment 0 at 720p includes init segment (ftyp+moov) + moof+mdat.
  const seg0 = await call('GET', `/api/abr/${meta.id}/segment?sid=tab1&seg=0&q=720`, { Host: 'localhost:' + port });
  assert.equal(seg0.status, 200);
  assert.equal(seg0.headers['x-abr-has-init'], '1');
  assert.equal(seg0.headers['x-abr-producer-start'], '0');
  assert.match(seg0.headers['x-abr-mime'], /avc1\./);
  assert.equal(seg0.body.subarray(4, 8).toString('ascii'), 'ftyp');

  // Segment 1 at 720p reuses the running producer without repeating init unless requested.
  const seg1 = await call('GET', `/api/abr/${meta.id}/segment?sid=tab1&seg=1&q=720&init=0`, { Host: 'localhost:' + port });
  assert.equal(seg1.status, 200);
  assert.equal(seg1.headers['x-abr-has-init'], '0');
  assert.equal(seg1.headers['x-abr-producer-start'], '0');
  assert.equal(seg1.body.subarray(4, 8).toString('ascii'), 'moof');

  // Segment 2 switches seamlessly to 480p starting at producer offset 4s with new init + 480p video.
  const seg2 = await call('GET', `/api/abr/${meta.id}/segment?sid=tab1&seg=2&q=480`, { Host: 'localhost:' + port });
  assert.equal(seg2.status, 200);
  assert.equal(seg2.headers['x-abr-has-init'], '1');
  assert.equal(seg2.headers['x-abr-quality'], '480');
  assert.equal(seg2.headers['x-abr-producer-start'], '4');
  const seg2File = path.join(tmpDir, 'seg2-480.mp4');
  await fsp.writeFile(seg2File, seg2.body);
  const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', seg2File], { encoding: 'utf8' }));
  assert.equal(probe.streams.find(s => s.codec_type === 'video').height, 480);

  // Requesting far beyond the 6s video returns 204 EOF cleanly.
  const pastEnd = await call('GET', `/api/abr/${meta.id}/segment?sid=tab1&seg=10&q=480`, { Host: 'localhost:' + port });
  assert.equal(pastEnd.status, 204);
  assert.equal(pastEnd.headers['x-abr-eof'], '1');

  // Two simultaneous device sessions play independent streams without closing each other.
  try {
    const res2 = await call('POST', '/api/resolve', {
      Host: 'localhost:' + port, 'Content-Type': 'application/json', 'X-STREAM-ACTION': 'resolve',
    }, JSON.stringify({ url: pathToFileURL(srcVideo).href }));
    assert.equal(res2.status, 200);
    const meta2 = JSON.parse(res2.body.toString());
    const [devA, devB] = await Promise.all([
      call('GET', `/api/abr/${meta.id}/segment?sid=deviceA&seg=0&q=720`, { Host: 'localhost:' + port }),
      call('GET', `/api/abr/${meta2.id}/segment?sid=deviceB&seg=0&q=480`, { Host: 'localhost:' + port }),
    ]);
    assert.equal(devA.status, 200);
    assert.equal(devB.status, 200);
    const [devA1, devB1] = await Promise.all([
      call('GET', `/api/abr/${meta.id}/segment?sid=deviceA&seg=1&q=720&init=0`, { Host: 'localhost:' + port }),
      call('GET', `/api/abr/${meta2.id}/segment?sid=deviceB&seg=1&q=480&init=0`, { Host: 'localhost:' + port }),
    ]);
    assert.equal(devA1.status, 200);
    assert.equal(devA1.headers['x-abr-has-init'], '0');
    assert.equal(devB1.status, 200);
    assert.equal(devB1.headers['x-abr-has-init'], '0');
  } finally {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
});
