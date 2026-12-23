const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { launchGame } = require('./launcher-core');

let mainWindow = null;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'eagle-hub-settings.json');
}

function getGameDir() {
  return path.join(app.getPath('userData'), '.eaglehub');
}

function getRuntimeDir() {
  return path.join(app.getPath('userData'), 'runtime');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#070b14',
    title: 'Eagle Hub Client',
    icon: path.join(__dirname, 'src', 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// Window Controls
ipcMain.on('win-minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('win-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win-close', () => mainWindow && mainWindow.close());

// Open Game Folder
ipcMain.handle('open-game-dir', async () => {
  const dir = getGameDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return { ok: true, dir };
});

// Persistent Settings
ipcMain.handle('load-settings', () => {
  try {
    const file = getSettingsPath();
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  return null;
});

ipcMain.handle('save-settings', (_event, data) => {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(data, null, 2), 'utf8');
    return { ok: true };
  } catch (err) {
    console.error('Failed to save settings:', err);
    return { ok: false, error: err.message };
  }
});

// Real Auto-Install & Launch Handler (Java + Vanilla / Fabric / Forge / NeoForge)
ipcMain.handle('launch-minecraft', async (_event, payload) => {
  try {
    const result = await launchGame(
      {
        mcVersion: payload.mcVersion || '1.21.4',
        loader: payload.loader || 'vanilla',
        username: payload.username || 'EaglePilot',
        ram: payload.ram || 4,
        serverIp: payload.serverIp || '',
        gameDir: getGameDir(),
        runtimeRoot: getRuntimeDir(),
      },
      (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('launch-progress', progress);
        }
      },
      (code) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('launch-closed', { code });
        }
      }
    );
    return result;
  } catch (err) {
    console.error('Launch failed:', err);
    return { ok: false, error: err.message || String(err) };
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
