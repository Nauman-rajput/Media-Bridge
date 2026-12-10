# STREAM — Open Video Streamer

A zero-npm-dependency online video streamer and adaptive bitrate (ABR) player built with Node.js 22+, `ffmpeg`, `yt-dlp`, and vanilla HTML/CSS/JS.

## Deployment Modes

### 1. GitHub Pages (Static Web Mode)
When hosted statically on GitHub Pages, STREAM runs in **Browser Mode**:
- Plays **direct `.mp4` / `.webm` / `.mov` URLs** and **local video files** (via the **File** button or drag-and-drop) directly in the browser.
- Includes theater UI, ambient lighting, SRT/VTT subtitles, screenshots, PiP, playback speed, and keyboard shortcuts.

### 2. Full Node.js + yt-dlp + FFmpeg Server (Local Computer)
Run the included zero-dependency Node.js server on your computer to resolve **YouTube links, open video pages, M3U8 streams, proxy CORS-blocked URLs, and run adaptive bitrate FFmpeg transcoding**:

#### Quick Start (Windows)
1. Install **Node.js 22+**.
2. Windows `ffmpeg`, `ffprobe`, `ffplay` archives and `yt-dlp.exe` are bundled in the `ffmpeg/` folder (`ffmpeg/*.zip` are compressed to fit under GitHub's file size limit).
3. Double-click `START_STREAM.bat` — it automatically extracts `ffmpeg/*.zip`, creates `config.json` from `config.example.json` if missing, and launches `http://localhost:8010`.

#### Linux / Docker
- On Linux, install `ffmpeg` and `yt-dlp` via your package manager (or run `start_stream.sh`).
- A `Dockerfile` is also included (`PUBLIC_SERVER=1`) for containerized deployments.
