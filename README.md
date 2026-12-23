# Eagle Hub Client v2.5 — Auto-Installing Desktop Launcher

A frameless dark glassmorphic Minecraft desktop launcher with automatic runtime & mod-loader setup.

## What Happens Automatically When You Click PLAY

- **Auto Java:** Detects the required Java version (`21` for MC 1.20.5+, `17` for 1.17–1.20.4, `8` for 1.16.5 and older) and automatically downloads Eclipse Temurin portable JRE from Adoptium if missing.
- **Vanilla Minecraft:** Downloads client JAR, libraries, natives, and assets via `minecraft-launcher-core`.
- **Fabric:** Fetches the latest loader version from Fabric Meta API and writes the version JSON automatically.
- **Forge:** Looks up the recommended/latest Forge build for the chosen MC version, downloads the installer, and runs `--installClient` headlessly.
- **NeoForge:** Looks up the matching NeoForge release (MC 1.20.2+), downloads the installer, and runs `--installClient` headlessly.

## Run Locally

```bash
npm install
npm start
```

## Build Windows `.exe` with GitHub Actions

1. Create a GitHub repository and push **all contents** of this folder (including the hidden `.github/workflows/build-win.yml` file) to the `main` branch.
2. Open the **Actions** tab on GitHub and wait for **Build Eagle Hub Windows EXE** to finish.
3. Download **Eagle-Hub-Setup-EXE** from the **Artifacts** section and extract your `.exe` installer.

## Custom Icon

`src/assets/icon.ico` is pre-generated from `src/assets/logo.jpg` and already configured in `package.json`.

## Game Directory

Instances, mods, saves, and downloaded Java runtimes are stored inside Electron's `userData` folder (`.eaglehub` and `runtime`). Click **Folder** in the launcher or inspect `main.js`.

## Auth Note

This build uses local/offline authentication (`Authenticator.getAuth(username)`) out of the box so you can launch immediately. For online-mode Microsoft accounts (e.g., Hypixel), install `msmc` and swap the `authorization` object inside `launcher-core.js`.
