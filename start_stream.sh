#!/usr/bin/env bash
# Media Bridge - Local Media Hub (Linux / Ubuntu)
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
    echo "[ERROR] Node.js is not installed! Media Bridge requires Node.js 22 or newer."
    exit 1
fi

NODE_MAJOR=$(node -e "console.log(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "[ERROR] Node.js version is too old: v$(node -v). Media Bridge requires Node.js 22 or newer."
    exit 1
fi

CONFIG_PATH="${STREAM_CONFIG_PATH:-$SCRIPT_DIR/config.linux.json}"
if [ ! -f "$CONFIG_PATH" ]; then
    CONFIG_PATH="$SCRIPT_DIR/config.json"
fi
if [ ! -f "$CONFIG_PATH" ] && [ -f "$SCRIPT_DIR/config.example.json" ]; then
    cp "$SCRIPT_DIR/config.example.json" "$SCRIPT_DIR/config.json"
    CONFIG_PATH="$SCRIPT_DIR/config.json"
fi
export STREAM_CONFIG_PATH="$CONFIG_PATH"

case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*)
        if [ ! -f "$SCRIPT_DIR/ffmpeg/ffmpeg.exe" ] && [ -f "$SCRIPT_DIR/ffmpeg/ffmpeg.zip" ]; then
            echo "Extracting bundled FFmpeg tools..."
            powershell.exe -NoProfile -Command "Get-ChildItem '$SCRIPT_DIR/ffmpeg/*.zip' | ForEach-Object { Expand-Archive -Path \$_.FullName -DestinationPath '$SCRIPT_DIR/ffmpeg' -Force }"
        fi
        ;;
    *)
        if ! command -v ffmpeg >/dev/null 2>&1; then
            echo "[WARN] ffmpeg not found in PATH. Install it (e.g. sudo apt install ffmpeg yt-dlp or brew install ffmpeg yt-dlp)."
        fi
        if ! command -v yt-dlp >/dev/null 2>&1; then
            echo "[WARN] yt-dlp not found in PATH. Install it for YouTube/site extraction."
        fi
        ;;
esac

node -e "
try {
  const fs = require('node:fs');
  const { validateConfig, getLanAddresses } = require('./server.js');
  const config = validateConfig(JSON.parse(fs.readFileSync(process.env.STREAM_CONFIG_PATH, 'utf8')));
  const port = Number(process.env.PORT || config.port || 8010);
  const lan = getLanAddresses();
  console.log('========================================');
  console.log('      Media Bridge - Local Media Hub');
  console.log('========================================');
  if (config.lanAccess) {
    console.log('LAN access: ON');
    if (lan.length) {
      console.log('LAN connection: CONNECTED');
      console.log('Phone / LAN PIN: ' + config.lanPin);
      console.log('LAN link(s):');
      lan.forEach(item => console.log('  - http://' + item.address + ':' + port + ' (' + item.name + ')'));
      console.log('Local link: http://localhost:' + port);
    } else {
      console.log('LAN connection: NOT CONNECTED (no Wi-Fi / Ethernet LAN IP found)');
      console.log('Phone / LAN PIN: ' + config.lanPin);
      console.log('Local link: http://localhost:' + port + ' (this computer only)');
      console.log('Connect to Wi-Fi or Ethernet for phone / LAN access.');
    }
  } else {
    console.log('LAN access: OFF - this computer only');
    console.log('LAN connection: ' + (lan.length ? 'CONNECTED (' + lan[0].address + ' - disabled in config)' : 'NOT CONNECTED'));
    console.log('Local link: http://localhost:' + port);
  }
  console.log('========================================');
} catch (error) {
  console.error('[CONFIG ERROR] ' + error.message);
  process.exit(1);
}
"

exec node "$SCRIPT_DIR/server.js" "$@"
