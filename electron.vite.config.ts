import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "electron-vite"
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { validate } from "./src/infrastructure/config/environment"

const root = dirname(fileURLToPath(import.meta.url))
const pkgJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as { version?: string }

export default defineConfig(({ command, mode }) => {
  // Production builds must receive configuration through the process environment.
  // Keep .env loading for local dev/preview only.
  const fileEnv = command === "build" ? {} : loadEnv(mode, root, "")
  const pick = (key: string): string => process.env[key]?.trim() || fileEnv[key]?.trim() || ""

  const appEnv = pick("APP_ENV") || (mode === "production" ? "prod" : mode === "uat" ? "uat" : "sit")
  const envFeedKey = appEnv === "prod" ? "UPDATE_FEED_URL_PROD" : appEnv === "uat" ? "UPDATE_FEED_URL_UAT" : "UPDATE_FEED_URL_SIT"
  const rawEnv = {
    APP_ENV: appEnv,
    ENABLE_API_LOG: pick("ENABLE_API_LOG"),
    ENABLE_IPC_LOG: pick("ENABLE_IPC_LOG"),
    BACKEND_HOST: pick("BACKEND_HOST"),
    MCP_REGISTRY_BASE_URL: pick("MCP_REGISTRY_BASE_URL"),
    MCP_REGISTRY_API_VERSION: pick("MCP_REGISTRY_API_VERSION"),
    UPDATE_FEED_URL: pick(envFeedKey) || pick("UPDATE_FEED_URL"),
  }

  if (command === "build") {
    if (!rawEnv.BACKEND_HOST) {
      throw new Error(
        "BACKEND_HOST is required for build. Export it or pass BACKEND_HOST=... to the build command.",
      )
    }
    validate(rawEnv)
  }

  const buildEnv = rawEnv
  const rendererEnv = {
    APP_ENV: buildEnv.APP_ENV,
    APP_VERSION: pkgJson.version ?? "1.0.0",
    ENABLE_API_LOG: buildEnv.ENABLE_API_LOG,
    ENABLE_IPC_LOG: buildEnv.ENABLE_IPC_LOG,
  }

  return {
    main: {
      define: {
        __APP_BUILD_ENV__: JSON.stringify(buildEnv),
        __APP_VERSION__: JSON.stringify(pkgJson.version ?? "1.0.0"),
      },
      build: {
        lib: {
          entry: {
            index: resolve(root, "src/desktop/main/index.ts"),
            "harness-server": resolve(root, "src/harness-server/index.ts"),
          },
        },
      },
    },
    preload: {
      build: {
        lib: {
          entry: resolve(root, "src/desktop/preload/index.ts"),
          formats: ["cjs"],
        },
        rollupOptions: {
          output: {
            entryFileNames: "[name].cjs",
          },
        },
      },
    },
    renderer: {
      root: resolve(root, "src/desktop/renderer"),
      define: {
        __APP_RENDERER_ENV__: JSON.stringify(rendererEnv),
      },
      plugins: [react()],
      css: {
        preprocessorOptions: {
          scss: {
            additionalData: `@use "${resolve(root, "src/desktop/renderer/styles/_variables.scss").replace(/\\/g, "/")}" as *;\n@use "${resolve(root, "src/desktop/renderer/styles/_mixins.scss").replace(/\\/g, "/")}" as *;\n`,
          },
        },
      },
      build: {
        rollupOptions: {
          input: resolve(root, "src/desktop/renderer/index.html"),
        },
      },
    },
  }
})
