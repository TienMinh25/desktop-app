# ==============================================================================
# C-CodeX Desktop Builder Image (Windows + macOS cross-build via Wine)
# Usage:
#   docker build -t ccodex-builder .
#   docker run --rm --env-file .env -v "${PWD}/release:/app/release" ccodex-builder bun run build:win
# ==============================================================================
FROM electronuserland/builder:wine

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# IMPORTANT: Cache paths & Node extra CA bundle so Node/electron-builder trust corporate proxy CAs
ENV XDG_CACHE_HOME=/root/.cache
ENV ELECTRON_BUILDER_CACHE=/root/.cache/electron-builder
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt

# IMPORTANT: Auto-detect & trust corporate TLS inspection Root CA (e.g. MWG) during build; no-op on public networks
RUN set -e; \
    for host in registry.npmjs.org github.com objects.githubusercontent.com; do \
      if ! openssl s_client -connect "${host}:443" -servername "${host}" -verify_return_error </dev/null >/dev/null 2>&1; then \
        openssl s_client -showcerts -connect "${host}:443" -servername "${host}" </dev/null 2>/dev/null \
          | awk -v h="${host}" '/BEGIN CERTIFICATE/,/END CERTIFICATE/{ if(/BEGIN CERTIFICATE/){a++}; out="/usr/local/share/ca-certificates/proxy-" h "-" a ".crt"; print >out }'; \
      fi; \
    done; \
    update-ca-certificates

# Install Bun via npm (uses registry.npmjs.org)
RUN npm install -g bun

WORKDIR /app

# Install dependencies first for layer caching (skip Linux electron binary postinstall)
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts && \
    for pkg in win32-x64 darwin-x64 darwin-arm64; do \
      mkdir -p "node_modules/@vscode/ripgrep-${pkg}" && \
      curl -fsSL "https://registry.npmjs.org/@vscode/ripgrep-${pkg}/-/ripgrep-${pkg}-1.18.0.tgz" \
        | tar -xz -C "node_modules/@vscode/ripgrep-${pkg}" --strip-components=1 && \
      chmod +x "node_modules/@vscode/ripgrep-${pkg}/bin/"* || true; \
    done

# Copy source and build configuration
COPY . .

# Build-time environment variables (can be passed via --build-arg, -e / --env-file, or .env)
ARG BACKEND_HOST=""
ARG MCP_REGISTRY_BASE_URL="https://registry.modelcontextprotocol.io"
ARG MCP_REGISTRY_API_VERSION="v0.1"
ARG UPDATE_FEED_URL="https://updates.ccodex.com/releases"

ENV BACKEND_HOST=${BACKEND_HOST}
ENV MCP_REGISTRY_BASE_URL=${MCP_REGISTRY_BASE_URL}
ENV MCP_REGISTRY_API_VERSION=${MCP_REGISTRY_API_VERSION}
ENV UPDATE_FEED_URL=${UPDATE_FEED_URL}

# IMPORTANT: Entrypoint does 3 things on every `docker run`:
#   1. Seeds Electron SHASUMS256.txt locally so cached archives validate offline.
#   2. Runs the requested build command (`bun run build:win` / `build:mac` / `build:all`).
#   3. Renames output folders (win-unpacked, mac, mac-arm64, mac-universal) to <ENV>_<OS>_DD_MM_YYYY_HH_mm.
RUN cat <<'EOF' > /usr/local/bin/docker-entrypoint.sh
#!/usr/bin/env bash
set -euo pipefail
CACHE_DIR="${XDG_CACHE_HOME:-/root/.cache}/electron"
mkdir -p "$CACHE_DIR"
node -e '
  const fs = require("fs");
  const path = require("path");
  const v = require("./node_modules/electron/package.json").version;
  const c = require("./node_modules/electron/checksums.json");
  const f = path.join(process.argv[1], "SHASUMS256.txt-" + v);
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, Object.entries(c).map(([k, h]) => h + " *" + k).join("\n") + "\n");
  }
' "$CACHE_DIR"
"$@"

# --- Auto-rename output folders (optional: remove this block to keep default win-unpacked / mac names) ---
node -e '
  const fs = require("fs");
  const path = require("path");
  const releaseDir = "/app/release";
  if (!fs.existsSync(releaseDir)) process.exit(0);
  const env = (process.env.APP_ENV || "sit").trim().toUpperCase();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  const stamp = `${parts.day}_${parts.month}_${parts.year}_${parts.hour}_${parts.minute}`;
  const targets = [
    ["win-unpacked", "Win"],
    ["mac", "Mac"],
    ["mac-arm64", "Mac-arm64"],
    ["mac-universal", "Mac-universal"],
  ];
  for (const [folder, label] of targets) {
    const src = path.join(releaseDir, folder);
    if (!fs.existsSync(src)) continue;
    const targetName = `${env}_${label}_${stamp}`;
    const dst = path.join(releaseDir, targetName);
    if (fs.existsSync(dst)) fs.rmSync(dst, { recursive: true, force: true });
    fs.renameSync(src, dst);
    console.log(`Renamed ${folder} -> ${targetName}`);
  }
'
# --- End auto-rename ---
EOF
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

# Default: build both Windows (.exe) and macOS (.zip) packages into /app/release
CMD ["bun", "run", "build:all"]
