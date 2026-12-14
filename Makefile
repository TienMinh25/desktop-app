SHELL := /bin/bash
.DEFAULT_GOAL := help

IMAGE_NAME ?= ccodex-builder
OUTPUT_DIR ?= release
ARCH ?= native
COMPRESSION ?= normal
CA_CERT ?=

# Values come only from the process environment or `make VAR=value`, never .env.
APP_ENV ?= sit
ENABLE_API_LOG ?= true
ENABLE_IPC_LOG ?= true
MCP_REGISTRY_BASE_URL ?= https://registry.modelcontextprotocol.io
MCP_REGISTRY_API_VERSION ?= v0.1
UPDATE_FEED_URL ?= https://updates.ccodex.com/releases

DOCKER_BUILD_ARGS = \
	--build-arg APP_ENV="$(APP_ENV)" \
	--build-arg ENABLE_API_LOG="$(ENABLE_API_LOG)" \
	--build-arg ENABLE_IPC_LOG="$(ENABLE_IPC_LOG)" \
	--build-arg BACKEND_HOST="$(BACKEND_HOST)" \
	--build-arg MCP_REGISTRY_BASE_URL="$(MCP_REGISTRY_BASE_URL)" \
	--build-arg MCP_REGISTRY_API_VERSION="$(MCP_REGISTRY_API_VERSION)" \
	--build-arg UPDATE_FEED_URL="$(UPDATE_FEED_URL)"

MAC_BUILD_ENV = APP_ENV="$(APP_ENV)" ENABLE_API_LOG="$(ENABLE_API_LOG)" ENABLE_IPC_LOG="$(ENABLE_IPC_LOG)" BACKEND_HOST="$(BACKEND_HOST)" MCP_REGISTRY_BASE_URL="$(MCP_REGISTRY_BASE_URL)" MCP_REGISTRY_API_VERSION="$(MCP_REGISTRY_API_VERSION)" UPDATE_FEED_URL="$(UPDATE_FEED_URL)"

.PHONY: help build build-mac build-win

help: ## Show the three build commands
	@printf '%s\n' \
		'make build-mac [ARCH=native|arm64|x64|universal]' \
		'make build-win' \
		'Optional: COMPRESSION=store uses less CPU and creates larger ZIPs.'

build-win: ## Build the Windows installer with Docker/Wine
	@set -e; \
	if [ -z "$(BACKEND_HOST)" ]; then echo "BACKEND_HOST is required. Export it or pass BACKEND_HOST=... to make." >&2; exit 2; fi; \
	docker build $(DOCKER_BUILD_ARGS) -t "$(IMAGE_NAME)" .; \
	mkdir -p "$(OUTPUT_DIR)"; \
	set --; \
	if [ -n "$(CA_CERT)" ]; then set -- "$$@" --env NODE_EXTRA_CA_CERTS=/run/build-ca.pem -v "$(abspath $(CA_CERT)):/run/build-ca.pem:ro"; fi; \
	docker run --rm "$$@" -v "$(abspath $(OUTPUT_DIR)):/app/release" "$(IMAGE_NAME)" bun run build:win

build-mac: ## Build Mac DMG and ZIP; choose ARCH=native, arm64, x64, or universal
	@set -e; \
	if [ -z "$(BACKEND_HOST)" ]; then echo "BACKEND_HOST is required. Export it or pass BACKEND_HOST=... to make." >&2; exit 2; fi; \
	download_ripgrep() { \
		arch="$$1"; package="node_modules/@vscode/ripgrep-$$arch"; \
		if [ ! -f "$$package/package.json" ]; then \
			version="$$(node -p 'require("./node_modules/@vscode/ripgrep/package.json").version')"; \
			mkdir -p "$$package"; \
			curl -fsSL "https://registry.npmjs.org/@vscode/ripgrep-$$arch/-/ripgrep-$$arch-$$version.tgz" | tar -xz -C "$$package" --strip-components=1; \
			chmod +x "$$package/bin/rg"; \
		fi; \
	}; \
	case "$(ARCH)" in \
		native) arch_flag="" ;; \
		arm64) download_ripgrep darwin-arm64; arch_flag="--arm64" ;; \
		x64) download_ripgrep darwin-x64; arch_flag="--x64" ;; \
		universal) download_ripgrep darwin-arm64; download_ripgrep darwin-x64; arch_flag="--universal" ;; \
		*) echo "ARCH must be native, arm64, x64, or universal." >&2; exit 2 ;; \
	esac; \
	mkdir -p "$(OUTPUT_DIR)"; \
	$(MAC_BUILD_ENV) bun run build; \
	$(MAC_BUILD_ENV) node --use-system-ca ./node_modules/electron-builder/cli.js --mac $$arch_flag --config.directories.output="$(OUTPUT_DIR)" --config.compression="$(COMPRESSION)"
