#!/usr/bin/env bash
# STREAM - Open Video Streamer (Linux / Ubuntu)
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
    echo "[ERROR] Node.js is not installed! STREAM requires Node.js 22 or newer."
    exit 1
fi

NODE_MAJOR=$(node -e "console.log(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "[ERROR] Node.js version is too old: v$(node -v). STREAM requires Node.js 22 or newer."
    exit 1
fi

CONFIG_PATH="${STREAM_CONFIG_PATH:-$SCRIPT_DIR/config.linux.json}"
if [ ! -f "$CONFIG_PATH" ]; then
    CONFIG_PATH="$SCRIPT_DIR/config.json"
fi
export STREAM_CONFIG_PATH="$CONFIG_PATH"

node -e "
try {
  const fs = require('node:fs');
  const { validateConfig, getLanAddresses } = require('./server.js');
  const config = validateConfig(JSON.parse(fs.readFileSync(process.env.STREAM_CONFIG_PATH, 'utf8')));
  const port = Number(process.env.PORT || config.port || 8010);
  const lan = getLanAddresses();
  console.log('========================================');
  console.log('      STREAM - Open Video Streamer');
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
