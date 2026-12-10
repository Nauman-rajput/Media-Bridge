#!/usr/bin/env bash
# Media Bridge - First-Time Setup & Launcher (Linux / macOS)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================"
echo "  Media Bridge - First-Time Setup"
echo "========================================"
echo "App folder: $SCRIPT_DIR"

if [ ! -f "$SCRIPT_DIR/server.js" ] || [ ! -f "$SCRIPT_DIR/public/index.html" ] || [ ! -f "$SCRIPT_DIR/package.json" ]; then
    echo "[ERROR] Core Media Bridge files (server.js, package.json, public/index.html) were not found in $SCRIPT_DIR."
    exit 1
fi

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
fi

has_node_22() {
    command -v node >/dev/null 2>&1 || return 1
    local major
    major="$(node -e "console.log(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
    [ "$major" -ge 22 ] 2>/dev/null
}

install_packages() {
    local pkgs=("$@")
    if command -v apt-get >/dev/null 2>&1; then
        $SUDO apt-get update
        $SUDO apt-get install -y "${pkgs[@]}"
    elif command -v dnf >/dev/null 2>&1; then
        $SUDO dnf install -y "${pkgs[@]}"
    elif command -v yum >/dev/null 2>&1; then
        $SUDO yum install -y "${pkgs[@]}"
    elif command -v pacman >/dev/null 2>&1; then
        $SUDO pacman -Sy --noconfirm "${pkgs[@]}"
    elif command -v zypper >/dev/null 2>&1; then
        $SUDO zypper install -y "${pkgs[@]}"
    elif command -v apk >/dev/null 2>&1; then
        $SUDO apk add --no-cache "${pkgs[@]}"
    elif command -v brew >/dev/null 2>&1; then
        brew install "${pkgs[@]}"
    else
        return 1
    fi
}

# --- 1. Check / Install Node.js 22+ ---
if ! has_node_22; then
    echo "[SETUP] Node.js 22+ not found. Attempting installation..."
    if command -v apt-get >/dev/null 2>&1; then
        if ! command -v curl >/dev/null 2>&1; then
            install_packages curl ca-certificates || true
        fi
        if command -v curl >/dev/null 2>&1; then
            curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
            $SUDO apt-get install -y nodejs
        fi
    elif command -v dnf >/dev/null 2>&1 || command -v pacman >/dev/null 2>&1 || command -v apk >/dev/null 2>&1 || command -v brew >/dev/null 2>&1; then
        install_packages nodejs || true
    fi
fi

if ! has_node_22; then
    echo "[ERROR] Node.js 22 or newer is required."
    echo "Install Node.js 22+ from https://nodejs.org/ or via nvm, then run ./setup.sh again."
    exit 1
fi
echo "[OK] Node.js $(node -v)"

# --- 2. Check / Install FFmpeg, FFprobe & yt-dlp ---
TOOLS_DIR="$SCRIPT_DIR/ffmpeg"
OS_NAME="$(uname -s 2>/dev/null || echo Linux)"

case "$OS_NAME" in
    MINGW*|MSYS*|CYGWIN*)
        if [ -f "$TOOLS_DIR/ffmpeg.zip" ] && [ ! -f "$TOOLS_DIR/ffmpeg.exe" ]; then
            echo "[SETUP] Extracting bundled FFmpeg tools..."
            powershell.exe -NoProfile -Command "Get-ChildItem '$TOOLS_DIR/*.zip' | ForEach-Object { Expand-Archive -Path \$_.FullName -DestinationPath '$TOOLS_DIR' -Force }"
        fi
        if [ ! -f "$TOOLS_DIR/ffmpeg.exe" ] && [ -f "$SCRIPT_DIR/../ffmpeg/ffmpeg.exe" ]; then
            TOOLS_DIR="$(cd "$SCRIPT_DIR/../ffmpeg" && pwd)"
        fi
        ;;
    *)
        if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
            echo "[SETUP] FFmpeg/FFprobe not found. Attempting installation..."
            install_packages ffmpeg || echo "[WARN] Could not install ffmpeg automatically. Install ffmpeg manually for transcoding/ABR."
        fi
        if ! command -v yt-dlp >/dev/null 2>&1 && [ ! -x "$TOOLS_DIR/yt-dlp" ]; then
            echo "[SETUP] Downloading yt-dlp into $TOOLS_DIR..."
            mkdir -p "$TOOLS_DIR"
            if command -v curl >/dev/null 2>&1; then
                curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" -o "$TOOLS_DIR/yt-dlp" || true
            elif command -v wget >/dev/null 2>&1; then
                wget -qO "$TOOLS_DIR/yt-dlp" "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" || true
            fi
            if [ -f "$TOOLS_DIR/yt-dlp" ]; then
                chmod +x "$TOOLS_DIR/yt-dlp"
            else
                echo "[WARN] Could not download yt-dlp automatically. Install yt-dlp manually for YouTube/site links."
            fi
        fi
        ;;
esac

# --- 3. Configure config file & verify locations ---
CONFIG_PATH="${STREAM_CONFIG_PATH:-}"
if [ -z "$CONFIG_PATH" ]; then
    if [ -f "$SCRIPT_DIR/config.linux.json" ]; then
        CONFIG_PATH="$SCRIPT_DIR/config.linux.json"
    else
        CONFIG_PATH="$SCRIPT_DIR/config.json"
    fi
fi
export STREAM_CONFIG_PATH="$CONFIG_PATH"

node -e '
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { validateConfig, getLanAddresses } = require("./server.js");

const appDir = path.resolve(process.argv[1]);
const toolsDir = path.resolve(process.argv[2]);
const cfgPath = path.resolve(process.argv[3]);
const exPath = path.join(appDir, "config.example.json");
const isWin = process.platform === "win32";
const exe = isWin ? ".exe" : "";

const isNew = !fs.existsSync(cfgPath);
let raw = {};
if (!isNew) raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
else if (fs.existsSync(exPath)) raw = JSON.parse(fs.readFileSync(exPath, "utf8"));

const hasLocalBin = name => fs.existsSync(path.join(toolsDir, name + exe));
const hasPathBin = name => {
  try { execFileSync(isWin ? "where" : "which", [name], { stdio: "ignore" }); return true; }
  catch { return false; }
};

if (hasLocalBin("ffmpeg") || hasLocalBin("yt-dlp")) {
  if (isNew || !raw.toolsFolder || !fs.existsSync(path.resolve(appDir, raw.toolsFolder))) {
    raw.toolsFolder = toolsDir;
  }
} else if (isNew && hasPathBin("ffmpeg")) {
  raw.toolsFolder = "";
}

const cfg = validateConfig(raw);
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");
const port = Number(process.env.PORT || cfg.port || 8010);

console.log("[OK] Config file : " + cfgPath);
console.log("[OK] Tools folder: " + (cfg.toolsFolder || "system PATH"));
for (const tool of ["ffmpeg", "ffprobe", "yt-dlp"]) {
  const status = (cfg.toolsFolder && fs.existsSync(path.join(path.resolve(appDir, cfg.toolsFolder), tool + exe)))
    ? "ready (tools folder)"
    : (hasPathBin(tool) ? "ready (PATH)" : "not found");
  console.log("     - " + tool + ": " + status);
}
console.log("----------------------------------------");
console.log("Local URL : http://localhost:" + port);
if (cfg.lanAccess) {
  const lan = getLanAddresses();
  console.log("LAN access: ON (PIN: " + cfg.lanPin + ")");
  lan.forEach(i => console.log("LAN URL   : http://" + i.address + ":" + port + " (" + i.name + ")"));
} else {
  console.log("LAN access: OFF (this computer only)");
}
console.log("========================================");
' "$SCRIPT_DIR" "$TOOLS_DIR" "$CONFIG_PATH"

# --- 4. Syntax verification ---
node --check "$SCRIPT_DIR/server.js"
node --check "$SCRIPT_DIR/remote-stream.js"
node --check "$SCRIPT_DIR/abr.js"
echo "[OK] Server files verified."

if [ "${1:-}" = "--no-start" ]; then
    echo "[DONE] Setup completed cleanly."
    exit 0
fi

echo ""
echo "Starting Media Bridge..."
exec node "$SCRIPT_DIR/server.js" "$@"
