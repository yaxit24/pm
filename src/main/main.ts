/* eslint global-require: off, no-console: off, promise/always-return: off */

/**
 * This module executes inside of electron's main process. You can start
 * electron renderer process from here and communicate with the other processes
 * through IPC.
 *
 * When running `npm run build` or `npm run build:main`, this file is compiled to
 * `./src/main.js` using webpack. This gives us some performance wins.
 */
import path from 'path';
import fs from 'fs';
import { app, BrowserWindow, shell, ipcMain, safeStorage } from 'electron';
import { autoUpdater } from 'electron-updater';
import log from 'electron-log';
import WS from 'ws';
import MenuBuilder from './menu';
import { resolveHtmlPath } from './util';

app.commandLine.appendSwitch(
  'enable-features',
  'MacLoopbackAudioForScreenShare,PulseaudioLoopbackForScreenShare'
);

class AppUpdater {
  constructor() {
    log.transports.file.level = 'info';
    autoUpdater.logger = log;
    autoUpdater.checkForUpdatesAndNotify();
  }
}

let mainWindow: BrowserWindow | null = null;

// ── Encrypted API Key Store ─────────────────────────────────────
const CONFIG_DIR = path.join(app.getPath('userData'), 'config');
if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });

function keyFile(provider: string) {
  return path.join(CONFIG_DIR, `${provider}.enc`);
}

function canEncrypt() {
  return safeStorage.isEncryptionAvailable();
}

ipcMain.handle('renderer/set-api-key', async (_event, provider: string, apiKey: string) => {
  try {
    const data = canEncrypt() ? safeStorage.encryptString(apiKey) : Buffer.from(apiKey, 'utf-8');
    fs.writeFileSync(keyFile(provider), data);
    return true;
  } catch (err) {
    console.error('Failed to save API key:', err);
    return false;
  }
});

ipcMain.handle('renderer/get-api-key', async (_event, provider: string) => {
  try {
    const file = keyFile(provider);
    if (!fs.existsSync(file)) return '';
    const data = fs.readFileSync(file);
    return canEncrypt() ? safeStorage.decryptString(data) : data.toString('utf-8');
  } catch {
    return '';
  }
});

ipcMain.handle('renderer/has-api-key', async (_event, provider: string) => {
  return fs.existsSync(keyFile(provider));
});

// ── Screenshot Capture ────────────────────────────────────────
ipcMain.handle('renderer/capture-screenshot', async () => {
  try {
    const screenshot = require('screenshot-desktop');
    const img = await screenshot({ format: 'png' });
    return img.toString('base64');
  } catch (err) {
    console.error('Screenshot failed:', err);
    return null;
  }
});

// ── Version ────────────────────────────────────────────────────
ipcMain.handle('renderer/get-version', async () => app.getVersion());

// ── Legacy stubs (prevent crashes) ───────────────────────────
const stubs = [
  'renderer/set-auto-detect-meetings',
  'renderer/get-auto-detect-meetings',
  'renderer/get-is-private',
  'renderer/set-is-private',
  'renderer/set-auth-token',
  'renderer/get-auth-token',
];
stubs.forEach(stub => {
  ipcMain.handle(stub, async () => null);
});

ipcMain.handle('renderer/quit-app', () => app.quit());

ipcMain.handle('renderer/minimize-window', () => {
  if (mainWindow) {
    if (process.platform === 'darwin') {
      mainWindow.minimize();
    } else {
      mainWindow.minimize();
    }
  }
});

// ── Deepgram WebSocket Proxy (main process) ──────────────────
// Browser WebSockets cannot set Authorization headers.
// We run the WS from Node.js main process where ws library supports headers.
let dgWs: WS | null = null;
let dgAudioChunks = 0;
let dgMsgCount = 0;
let dgGeneration = 0; // Prevents stale callbacks from old connections

function dgLog(msg: string) {
  log.info(`[Deepgram] ${msg}`);
  try { mainWindow?.webContents.send('deepgram-log', msg); } catch {}
}

function dgKill() {
  // Use terminate() not close() - terminate() is safe at any readyState
  // close() throws "WebSocket was closed before the connection was established"
  // if called during CONNECTING state
  if (dgWs) {
    try { dgWs.terminate(); } catch {}
    dgWs = null;
  }
}

ipcMain.handle('deepgram-start', async (_event, apiKey: string) => {
  dgKill(); // Safely kill any previous connection
  dgAudioChunks = 0;
  dgMsgCount = 0;
  const gen = ++dgGeneration;

  if (!apiKey || apiKey.length < 10) {
    return { ok: false, error: 'API key is too short or empty' };
  }
  dgLog(`[gen=${gen}] Key: ${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`);

  const params = new URLSearchParams({
    model: 'nova-2',
    language: 'en',
    punctuate: 'true',
    interim_results: 'true',
    endpointing: '300',
    smart_format: 'true',
    filler_words: 'true',
  });
  const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
  dgLog(`[gen=${gen}] URL: ${url}`);

  return new Promise<{ ok: boolean; error?: string }>((resolve) => {
    let resolved = false;

    const ws = new WS(url, {
      headers: { Authorization: `Token ${apiKey}` },
    });
    dgWs = ws;

    ws.on('open', () => {
      if (gen !== dgGeneration) { ws.terminate(); return; }
      dgLog(`[gen=${gen}] WebSocket OPEN`);
      if (!resolved) { resolved = true; resolve({ ok: true }); }
      mainWindow?.webContents.send('deepgram-connection', true);
    });

    ws.on('message', (data: WS.RawData) => {
      if (gen !== dgGeneration) return;
      dgMsgCount++;
      try {
        const parsed = JSON.parse(data.toString());
        const transcript = parsed.channel?.alternatives?.[0]?.transcript ?? '';
        const confidence = parsed.channel?.alternatives?.[0]?.confidence ?? 0;
        const isFinal = parsed.is_final === true || parsed.speech_final === true;

        // Log every message for first 10, then every 10th
        if (dgMsgCount <= 10 || dgMsgCount % 10 === 0) {
          dgLog(`[gen=${gen}] MSG #${dgMsgCount} type=${parsed.type} final=${isFinal} conf=${confidence} text="${transcript.slice(0, 50)}"`);
        }

        if (parsed.type === 'error') {
          const errMsg = parsed.description || parsed.message || 'Unknown error';
          dgLog(`[gen=${gen}] Deepgram error: ${errMsg}`);
          mainWindow?.webContents.send('deepgram-error', `Deepgram: ${errMsg}`);
          return;
        }

        // Send ALL transcripts (even interim) so renderer can display partial results
        if (transcript && transcript.trim()) {
          mainWindow?.webContents.send('deepgram-transcript', transcript.trim(), isFinal);
        }
      } catch {
        dgLog(`[gen=${gen}] Non-JSON: ${data.toString().slice(0, 80)}`);
      }
    });

    ws.on('error', (err: Error) => {
      dgLog(`[gen=${gen}] WS ERROR: ${err.message}`);
      if (gen !== dgGeneration) return;
      if (!resolved) { resolved = true; resolve({ ok: false, error: err.message }); }
      mainWindow?.webContents.send('deepgram-error', `Connection error: ${err.message}`);
      dgWs = null;
    });

    ws.on('close', (code: number, reason: Buffer) => {
      const r = reason.toString() || 'no reason';
      dgLog(`[gen=${gen}] WS CLOSED code=${code} reason=${r}`);
      if (gen !== dgGeneration) return;
      if (!resolved) { resolved = true; resolve({ ok: false, error: `Closed (${code}: ${r})` }); }
      mainWindow?.webContents.send('deepgram-connection', false);
      dgWs = null;
    });

    setTimeout(() => {
      if (!resolved && gen === dgGeneration) {
        resolved = true;
        dgLog(`[gen=${gen}] Timeout - no response in 10s`);
        resolve({ ok: false, error: 'Connection timeout (10s)' });
        dgKill();
      }
    }, 10000);
  });
});

ipcMain.handle('deepgram-audio', async (_event, audioData: any) => {
  if (dgWs && dgWs.readyState === WS.OPEN) {
    // Log the actual type of data received for first chunk (diagnostic)
    if (dgAudioChunks === 0) {
      const typeName = audioData?.constructor?.name || typeof audioData;
      dgLog(`Audio data type: ${typeName}, isBuffer=${Buffer.isBuffer(audioData)}, isUint8Array=${audioData instanceof Uint8Array}`);
    }
    const buf = Buffer.isBuffer(audioData) ? audioData : Buffer.from(audioData);
    dgWs.send(buf);
    dgAudioChunks++;
    if (dgAudioChunks <= 3 || dgAudioChunks % 40 === 0) {
      dgLog(`Audio chunk #${dgAudioChunks} size=${buf.length}`);
    }
  }
});

ipcMain.handle('deepgram-stop', async () => {
  dgLog(`Stopping. Sent ${dgAudioChunks} chunks, received ${dgMsgCount} msgs`);
  dgKill();
});


if (process.env.NODE_ENV === 'production') {
  const sourceMapSupport = require('source-map-support');
  sourceMapSupport.install();
}

const isDebug =
  process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

if (isDebug) {
  require('electron-debug').default();
}

const installExtensions = async () => {
  const installer = require('electron-devtools-installer');
  const forceDownload = !!process.env.UPGRADE_EXTENSIONS;
  const extensions = ['REACT_DEVELOPER_TOOLS'];

  return installer
    .default(
      extensions.map((name) => installer[name]),
      forceDownload,
    )
    .catch(console.log);
};

const createWindow = async () => {
  const RESOURCES_PATH = app.isPackaged
    ? path.join(process.resourcesPath, 'assets')
    : path.join(__dirname, '../../assets');

  const getAssetPath = (...paths: string[]): string => {
    return path.join(RESOURCES_PATH, ...paths);
  };

  mainWindow = new BrowserWindow({
    show: false,
    width: 560,
    height: 680,
    icon: getAssetPath('icon.png'),
    transparent: true,
    roundedCorners: true,
    hasShadow: true,
    alwaysOnTop: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    movable: true,
    type: 'panel',
    webPreferences: {
      experimentalFeatures: true,
      preload: app.isPackaged
        ? path.join(__dirname, 'preload.js')
        : path.join(__dirname, '../../.erb/dll/preload.js'),
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  mainWindow.webContents.setBackgroundThrottling(false);
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setContentProtection(true);

  mainWindow.loadURL(resolveHtmlPath('index.html'));

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined');
    }
    if (process.env.START_MINIMIZED) {
      mainWindow.minimize();
    } else {
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const menuBuilder = new MenuBuilder(mainWindow);
  menuBuilder.buildMenu();

  // Open urls in the user's browser
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url);
    return { action: 'deny' };
  });

  // Remove this if your app does not use auto updates
  // eslint-disable-next-line
  new AppUpdater();
};

/**
 * Add event listeners...
 */

app.on('window-all-closed', () => {
  // Respect the OSX convention of having the application in memory even
  // after all windows have been closed
  if (process.platform !== 'darwin') {
    app.quit();
  }
});


app
  .whenReady()
  .then(() => {
    createWindow();
    app.on('activate', () => {
      // On macOS it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (mainWindow === null) createWindow();
    });
  })
  .catch(console.log);
