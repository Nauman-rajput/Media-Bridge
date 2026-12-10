<div align="center">

<img src="public/logo.png" alt="Media Bridge logo" width="112" height="112">

# Media Bridge

**A self-hosted media hub for local video playback, direct links, and online streams.**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?logo=javascript&logoColor=111111)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/Nauman-rajput/Media-Bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Nauman-rajput/Media-Bridge/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Nauman-rajput/Media-Bridge/actions/workflows/codeql.yml/badge.svg)](https://github.com/Nauman-rajput/Media-Bridge/actions/workflows/codeql.yml)

[Repository](https://github.com/Nauman-rajput/Media-Bridge) · [Live Web Demo](https://nauman-rajput.github.io/Media-Bridge/) · [Issues](https://github.com/Nauman-rajput/Media-Bridge/issues) · [Security](SECURITY.md)

</div>

---

## Overview

Media Bridge is a lightweight, self-hosted media hub built with vanilla HTML, CSS, and JavaScript, backed by a Node.js server. It brings local video playback and online streaming into one interface, with playback controls, subtitle support, and optional FFmpeg-based stream compatibility.

The project is designed to run on your own computer. It does not require a front-end framework or an npm dependency installation.

## Features

- **Local playback** — open video files directly from your device.
- **Multiple source types** — play direct video URLs, HLS/M3U8 streams, and supported open video pages.
- **Adaptive quality** — automatic quality selection with available manual resolution options.
- **Playback controls** — seek, volume, loop, playback speed, and fullscreen.
- **Subtitles** — load external SRT and VTT subtitle files.
- **Picture-in-Picture** — keep video visible in a floating player where the browser supports it.
- **Screenshots** — capture a frame from the playing video.
- **Viewing history** — access recently played streams.
- **Appearance settings** — dark/light theme and visual playback preferences.
- **Compatible streaming** — use FFmpeg for transcoding and stream compatibility when needed.
- **LAN and deployment options** — configurable local network access and Docker deployment.

## Requirements

- Windows, Linux, or another environment capable of running Node.js.
- **Node.js 22 or newer**.
- FFmpeg and FFprobe for server-side stream processing.
- yt-dlp for supported online video sources.

> The Windows launcher can extract the bundled FFmpeg archives and prepare the local configuration automatically.

## Getting Started

### Windows

1. Download or clone this repository.
2. Double-click **`setup.bat`** (first-time setup: checks/installs Node.js 22+, extracts bundled FFmpeg tools, downloads `yt-dlp.exe` if missing, configures `config.json` paths, verifies server files, and starts the app).
3. Wait for the server to start.
4. Open **http://localhost:8010** in your browser.

For subsequent launches, you can run either `setup.bat` or `START_STREAM.bat`. Both automatically keep `config.json` and the bundled FFmpeg tools ready.

### Linux

1. Download or clone this repository.
2. Run **`setup.sh`** (first-time setup: checks/installs Node.js 22+, FFmpeg, FFprobe, and `yt-dlp`, prepares `config.json`, verifies server files, and starts the app):

```bash
chmod +x setup.sh start_stream.sh
./setup.sh
```

For subsequent launches, run `./setup.sh`, `./start_stream.sh`, or `node server.js`.

Open **http://localhost:8010**.

### Docker

A `Dockerfile` and `render.yaml` are included for container-based deployment. Review the deployment configuration and set the required environment variables for your environment before exposing the service publicly.

## Configuration

On first launch, create `config.json` from the example configuration if the Windows launcher has not already done so:

```bash
cp config.example.json config.json
```

Available example settings:

| Setting | Purpose |
| --- | --- |
| `toolsFolder` | Location of FFmpeg and related tools |
| `port` | Local server port (default: `8010`) |
| `logRequests` | Enable request logging |
| `lanAccess` | Allow access from devices on the local network |
| `publicServer` | Enable public-server mode |
| `lanPin` | PIN used by the LAN access flow when enabled |
| `maxCompatibleStreams` | Maximum number of compatible streams |

Keep private configuration and credentials out of version control. Use `config.example.json` as the shareable template. Review [SECURITY.md](SECURITY.md) before enabling LAN access or deploying the service publicly.

## Project Structure

```text
.
├── .github/            # Issue templates, pull request template, CI and CodeQL
├── public/             # Browser interface, styles, and client-side logic
├── ffmpeg/             # Bundled media tools and archives
├── tests/              # Automated tests
├── server.js           # Node.js application server
├── remote-stream.js    # Remote stream handling
├── abr.js              # Adaptive bitrate logic
├── START_STREAM.bat    # Windows launcher
├── setup.bat           # Windows first-time setup & launcher
├── setup.sh            # Linux/macOS first-time setup & launcher
├── start_stream.sh     # Linux launcher
├── Dockerfile          # Container build configuration
├── render.yaml         # Deployment configuration
├── config.example.json # Example server configuration
└── package.json        # Project metadata and scripts
```

## Development

The browser interface uses native web technologies. The server uses Node.js built-in modules.

Run the automated test suite with:

```bash
npm test
```

Start the application in development with:

```bash
npm run dev
```

Pull requests are checked by GitHub Actions. The repository also runs CodeQL analysis for JavaScript. These automated checks help identify issues but do not replace manual review or deployment hardening.

## Project Policies

- [Security Policy](SECURITY.md) — vulnerability reporting and deployment security guidance.
- [Privacy](PRIVACY.md) — data handled by the application and deployment considerations.
- [Contributing](CONTRIBUTING.md) — development workflow and pull request requirements.
- [Code of Conduct](CODE_OF_CONDUCT.md) — community participation standards.
- [Support](SUPPORT.md) — bug reports and troubleshooting.

## Troubleshooting

- **Server does not start:** confirm that Node.js 22 or newer is installed.
- **Media tools are not detected:** verify the FFmpeg/FFprobe files and the `toolsFolder` setting.
- **A remote source does not play:** source compatibility depends on the provider, available codecs, and stream format. Try the compatible-stream option when available.
- **A device on your network cannot connect:** check `lanAccess`, your firewall, and that both devices are on the same network.

## License

Media Bridge is released under the [MIT License](LICENSE). You may use, modify, and distribute the software subject to the terms of that license.

---

<div align="center">

**Media Bridge · Your local media, connected.**

</div>
