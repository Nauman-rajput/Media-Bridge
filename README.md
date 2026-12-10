<div align="center">

# FRAME Media Player

**A modern, self-hosted media player for local files, direct video links, and online streams.**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?logo=javascript&logoColor=111111)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![License](https://img.shields.io/badge/License-Not%20Specified-lightgrey)](#license)

[Repository](https://github.com/Nauman-rajput/FRAME-Local-Video-Player) · [Issues](https://github.com/Nauman-rajput/FRAME-Local-Video-Player/issues)

</div>

---

## Overview

FRAME Media Player is a lightweight, self-hosted media player project built with vanilla HTML, CSS, and JavaScript, backed by a Node.js server. It brings local video playback and online streaming into one interface, with playback controls, subtitle support, and optional FFmpeg-based stream compatibility.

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

1. Install [Node.js 22+](https://nodejs.org/).
2. Download or clone this repository.
3. Run `START_STREAM.bat`.
4. Wait for the server to start.
5. Open **http://localhost:8010** in your browser.

The launcher prepares `config.json` from `config.example.json` when no configuration file exists, then starts the server.

### Linux

Install Node.js 22+, FFmpeg, FFprobe, and yt-dlp using the package manager or installation method appropriate for your distribution.

Then run:

```bash
chmod +x start_stream.sh
./start_stream.sh
```

Alternatively, start the Node.js server directly:

```bash
node server.js
```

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
| `lanPin` | Optional PIN used by the LAN access flow |
| `maxCompatibleStreams` | Maximum number of compatible streams |

Keep private configuration and credentials out of version control. Use `config.example.json` as the shareable template.

## Project Structure

```text
.
├── public/             # Browser interface, styles, and client-side logic
├── ffmpeg/             # Bundled media tools and archives
├── tests/              # Automated tests
├── server.js           # Node.js application server
├── remote-stream.js    # Remote stream handling
├── abr.js              # Adaptive bitrate logic
├── START_STREAM.bat    # Windows launcher
├── start_stream.sh     # Linux launcher
├── Dockerfile          # Container build configuration
├── render.yaml         # Deployment configuration
├── config.example.json # Example server configuration
└── package.json        # Project metadata and scripts
```

## Development

Install no front-end packages; the browser interface uses native web technologies.

Run the automated test suite with:

```bash
npm test
```

Start the application in development with:

```bash
npm run dev
```

## Troubleshooting

- **Server does not start:** confirm that Node.js 22 or newer is installed.
- **Media tools are not detected:** verify the FFmpeg/FFprobe files and the `toolsFolder` setting.
- **A remote source does not play:** source compatibility depends on the provider, available codecs, and stream format. Try the compatible-stream option when available.
- **A device on your network cannot connect:** check `lanAccess`, your firewall, and that both devices are on the same network.

## License

No license file is currently included. Unless a license is added, the repository's default copyright applies and reuse or redistribution is not automatically granted.

---

<div align="center">

**FRAME Media Player · Local media. Online streams. One player.**

</div>
