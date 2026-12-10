# STREAM — Open Video Streamer

A zero-npm-dependency online video streamer and adaptive bitrate (ABR) player built with Node.js 22+, `ffmpeg`, `yt-dlp`, and vanilla HTML/CSS/JS.

## Deployment Modes

### 1. GitHub Pages (Static Web Mode)
When hosted statically on GitHub Pages, STREAM runs in **Browser Mode**:
- Plays **direct `.mp4` / `.webm` / `.mov` URLs** and **local video files** (via the **File** button or drag-and-drop) directly in the browser.
- Includes theater UI, ambient lighting, SRT/VTT subtitles, screenshots, PiP, playback speed, and keyboard shortcuts.

### 2. Full Node.js + yt-dlp + FFmpeg Server (Local or Cloud)
To resolve **YouTube links, open video pages, M3U8 streams, proxy CORS-blocked URLs, and run adaptive bitrate FFmpeg transcoding**, run the backend server:

#### Local Computer
1. Install **Node.js 22+**, plus `ffmpeg` and `yt-dlp`.
2. Copy `config.example.json` to `config.json` and configure `toolsFolder` (or keep `ffmpeg`/`yt-dlp` on `PATH`).
3. Run `node server.js` (or double-click `START_STREAM.bat` on Windows).

#### Cloud Server (Render / Railway / Fly.io via Docker)
This repository includes a `Dockerfile` and `render.yaml` preconfigured with Node 22, `ffmpeg`, and `yt-dlp` (`PUBLIC_SERVER=1`). Deploy the repo on Render/Railway/Fly.io using the Docker runtime for full YouTube, M3U8, and ABR streaming support.
