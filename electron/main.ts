import { app, BrowserWindow, ipcMain, shell, Menu, protocol, net, nativeTheme, Notification, dialog } from 'electron';
import path from 'path';
import os from 'os';
import fs from 'fs';
import { execFile, exec, spawn } from 'child_process';
import crypto from 'crypto';
import https from 'https';
import { pathToFileURL } from 'url';
import { Readable } from 'stream';
import { promisify } from 'util';
const execAsync = promisify(exec);
// File names are untrusted: every command that receives one goes through execFile (no shell).
const execFileAsync = promisify(execFile);
const psRun = (script: string, vars: Record<string, string>, timeout: number) =>
  execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout, env: { ...process.env, ...vars } });
import { autoUpdater } from 'electron-updater';
import { RcloneManager } from './rclone';
import { cleanShareUrl } from './shareLink';
import { FfmpegManager } from './ffmpeg';
import type { TransferTask } from '../src/types';

// MUST be called before app 'ready' event
protocol.registerSchemesAsPrivileged([
  { scheme: 'local-resource', privileges: { bypassCSP: true, stream: true, supportFetchAPI: true } },
  { scheme: 'reclone-stream', privileges: { bypassCSP: true, stream: true, supportFetchAPI: true } },
]);

const systemPaths = [
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
  '/usr/local/bin',
  '/Library/Frameworks/Python.framework/Versions/3.14/bin',
  '/Library/Frameworks/Python.framework/Versions/3.13/bin',
  '/Library/Frameworks/Python.framework/Versions/3.12/bin',
  `${os.homedir()}/.local/bin`,
  `${os.homedir()}/Library/Python/3.14/bin`,
  `${os.homedir()}/Library/Python/3.13/bin`,
  `${os.homedir()}/Library/Python/3.12/bin`,
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
];
process.env.PATH = `${systemPaths.join(':')}:${process.env.PATH || ''}`;

let mainWindow: BrowserWindow | null = null;
const rclone = new RcloneManager();
const ffmpeg = new FfmpegManager(() => app.getPath('userData'), (u, d, p) => rclone.httpsGet(u, d, p), (l, m) => rclone.log(l, m));

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 480,
    minHeight: 380,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    // macOS: fully see-through, the glass effect comes from the system. Other systems cannot do that, so they get a solid colour.
    backgroundColor: process.platform === 'darwin' ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#0c0d10' : '#f6f6f8'),
    transparent: process.platform === 'darwin',
    vibrancy: process.platform === 'darwin' ? 'under-window' : undefined,
    visualEffectState: 'active',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
    show: false,
  });

  // the page handles pinch itself (picture and PDF zoom in the preview); the whole window must not zoom
  mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});

  const logBacklog: any[] = [];
  ipcMain.handle('rclone:get-log-backlog', () => logBacklog);
  const progressLastSent = new Map<string, number>();
  const progressPending = new Map<string, { timer: NodeJS.Timeout }>();

  // Wire up log, progress, and OAuth URL opener
  rclone.setCallbacks(
    (logEntry) => {
      const entry = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: new Date().toLocaleTimeString(),
        ...logEntry,
      };
      // keep the latest lines so the log drawer can show what happened before it was opened (e.g. at start-up)
      logBacklog.push(entry);
      if (logBacklog.length > 300) logBacklog.shift();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('rclone:log', entry);
    },
    (progress: any) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        // Throttle "running" updates to ~10/s per task so fast transfers never flood the UI thread.
        // Any other status (completed, failed, paused...) goes out immediately and cancels a pending update.
        const id = String(progress.id);
        const send = (p: any) => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('rclone:transfer-progress', p);
        };
        const pending = progressPending.get(id);
        if (progress.status === 'running') {
          const now = Date.now();
          if (now - (progressLastSent.get(id) || 0) >= 100) {
            if (pending) { clearTimeout(pending.timer); progressPending.delete(id); }
            progressLastSent.set(id, now);
            send(progress);
          } else {
            if (pending) clearTimeout(pending.timer);
            const timer = setTimeout(() => {
              progressPending.delete(id);
              progressLastSent.set(id, Date.now());
              send(progress);
            }, 100);
            progressPending.set(id, { timer });
          }
        } else {
          if (pending) { clearTimeout(pending.timer); progressPending.delete(id); }
          progressLastSent.delete(id);
          send(progress);
        }
      }
      if (progress.status === 'completed') {
        if (Notification.isSupported()) {
          new Notification({
            title: 'העברת קבצים הושלמה בהצלחה! 🚀',
            body: progress.taskName ? `העברת "${progress.taskName}" הסתיימה בהצלחה` : 'משימת ההעברה הושלמה בהצלחה',
          }).show();
        }
      } else if (progress.status === 'failed') {
        if (Notification.isSupported()) {
          new Notification({
            title: 'העברת קבצים נכשלה ⚠️',
            body: progress.taskName ? `העברת "${progress.taskName}" נכשלה: ${progress.error || 'שגיאה'}` : 'משימת ההעברה נכשלה',
          }).show();
        }
      }
    },
    (oauthUrl) => {
      // Automatically launch default browser for OAuth login
      shell.openExternal(oauthUrl);
    }
  );

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const isDev = process.env.NODE_ENV === 'development';
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  setupMenu();
}

function setupMenu() {
  if (process.platform === 'darwin') {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'Reclone Pro',
        submenu: [
          { role: 'about', label: 'אודות Reclone Pro' },
          { type: 'separator' },
          {
            label: 'הגדרות...',
            accelerator: 'CmdOrCtrl+,',
            click: () => mainWindow?.webContents.send('rclone:open-settings'),
          },
          { type: 'separator' },
          { role: 'hide', label: 'הסתר את Reclone Pro' },
          { role: 'hideOthers', label: 'הסתר אחרים' },
          { role: 'unhide', label: 'הצג הכל' },
          { type: 'separator' },
          { role: 'quit', label: 'יציאה' },
        ],
      },
      {
        label: 'עריכה',
        submenu: [
          { role: 'undo', label: 'בטל' },
          { role: 'redo', label: 'בצע שוב' },
          { type: 'separator' },
          { role: 'cut', label: 'גזור' },
          { role: 'copy', label: 'העתק' },
          { role: 'paste', label: 'הדבק' },
          { role: 'selectAll', label: 'בחר הכל' },
        ],
      },
      {
        label: 'תצוגה',
        submenu: [
          { role: 'reload', label: 'טען מחדש' },
          { role: 'forceReload', label: 'טעינה מאולצת' },
          { role: 'toggleDevTools', label: 'כלי פיתוח' },
          { type: 'separator' },
          { role: 'resetZoom', label: 'איפוס זום' },
          { role: 'zoomIn', label: 'הגדל' },
          { role: 'zoomOut', label: 'הקטן' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: 'מסך מלא' },
        ],
      },
      {
        label: 'חלון',
        submenu: [
          { role: 'minimize', label: 'מזער' },
          { role: 'zoom', label: 'הגדל' },
          { type: 'separator' },
          { role: 'front', label: 'הבא הכל לחזית' },
        ],
      },
    ];

    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
}

// Window Management IPC Handlers
ipcMain.on('window-minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.on('window-close', () => {
  mainWindow?.close();
});

ipcMain.on('window:control', (_event, action) => {
  if (action === 'minimize') mainWindow?.minimize();
  if (action === 'maximize') {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize();
    else mainWindow?.maximize();
  }
  if (action === 'close') mainWindow?.close();
});

// Remotes & Files IPC Handlers
ipcMain.handle('rclone:list-remotes', async () => {
  return await rclone.listRemotes();
});

ipcMain.handle('rclone:list-items', async (_event, { remote, path: dirPath, showHidden }) => {
  return await rclone.listItems(remote, dirPath, showHidden);
});

ipcMain.handle('sync:preview', (_event, { id, srcRemote, srcPath, dstRemote, dstPath, mode, checksum, filters }) =>
  rclone.previewSync(id, srcRemote, srcPath, dstRemote, dstPath, mode === 'mirror' || mode === 'move' ? mode : 'update', !!checksum, filters));
ipcMain.handle('sync:preview-cancel', (_event, id: string) => { rclone.cancelSyncPreview(id); return true; });

ipcMain.handle('search:start', (event, { id, remote, path: dirPath, term }: { id: string; remote: string; path: string; term: string }) => {
  const send = (channel: string, payload: unknown) => { if (!event.sender.isDestroyed()) event.sender.send(channel, payload); };
  rclone.searchFiles(id, remote, dirPath, term,
    (items) => send('search:batch', { id, items }),
    (info) => send('search:done', { id, ...info }));
  return true;
});
ipcMain.handle('search:cancel', (_event, id: string) => { rclone.cancelSearch(id); return true; });

ipcMain.handle('rclone:get-storage-usage', async (_event, remote: string) => {
  return await rclone.getStorageUsage(remote);
});

ipcMain.handle('rclone:get-share-link', async (_event, { remote, filePath, isDir }: { remote: string; filePath: string; isDir?: boolean }) => {
  if (!remote || rclone.isLocalRemote(remote)) return { success: false, error: 'Public links are only available for cloud remotes.' };
  if (!rclone.getRcloneInfo().rcloneDetected) return { success: false, error: 'Rclone is not available.' };
  try {
    const url = await rclone.publicLink(remote, filePath);
    return { success: true, url: cleanShareUrl(url, typeof isDir === 'boolean' ? isDir : undefined) }; // removes only Google's ?usp=... tracking, never other parameters
  } catch (e: any) {
    return { success: false, error: String(e?.stderr || e?.message || 'Could not create a public link.').trim() };
  }
});


ipcMain.handle('rclone:create-folder', async (_event, { remote, path: dirPath, folderName }) => {
  return await rclone.createDirectory(remote, dirPath, folderName);
});

ipcMain.handle('rclone:delete-item', async (_event, { remote, itemPath, isDir }) => {
  return await rclone.deleteItem(remote, itemPath, isDir);
});

ipcMain.handle('rclone:rename-item', async (_event, { remote, oldPath, newPath }) => {
  return await rclone.renameItem(remote, oldPath, newPath);
});

// Accounts & Config IPC Handlers
ipcMain.handle('rclone:create-remote', async (_event, { name, type, params }) => {
  return await rclone.createRemote(name, type, params);
});

ipcMain.handle('rclone:create-union-remote', async (_event, { name, upstreams, policy }: { name: string; upstreams: string[]; policy?: string }) => {
  const ok = await rclone.createUnionRemote(name, upstreams, policy);
  if (ok && Notification.isSupported()) {
    new Notification({
      title: 'כונן איחוד וירטואלי נוצר בהצלחה! 🌐',
      body: `הכונן "${name}" מאחד ${upstreams.length} חשבונות ענן`,
    }).show();
  }
  return ok;
});

ipcMain.handle('app:show-notification', async (_event, { title, body }: { title: string; body: string }) => {
  if (Notification.isSupported()) {
    new Notification({ title, body }).show();
    return true;
  }
  return false;
});

ipcMain.handle('rclone:delete-remote', async (_event, name: string) => {
  return await rclone.deleteRemote(name);
});

ipcMain.handle('rclone:update-remote-key', async (_event, { name, clientId, clientSecret }: { name: string; clientId: string; clientSecret: string }) => {
  return await rclone.updateRemoteKey(name, clientId, clientSecret);
});

// Asks Google whether a Client ID exists (no secret needed). A known ID is sent on to the sign-in page, an unknown one to an error page.
ipcMain.handle('google:check-client-id', async (_event, clientId: string): Promise<{ ok: boolean; reason?: 'format' | 'unknown' | 'network' }> => {
  const id = String(clientId || '').trim();
  if (!/^[0-9A-Za-z._-]{10,200}\.apps\.googleusercontent\.com$/.test(id)) return { ok: false, reason: 'format' };
  const url = `https://accounts.google.com/o/oauth2/auth?client_id=${encodeURIComponent(id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:53682/')}&response_type=code&scope=${encodeURIComponent('https://www.googleapis.com/auth/drive')}&state=reclone-check`;
  return await new Promise((resolve) => {
    const req = https.get(url, { timeout: 15000 }, (res) => {
      const loc = String(res.headers.location || '');
      res.resume();
      if (loc.includes('/signin/oauth/error') || /invalid_client|OAuth%20client|oauth%2Ferror/i.test(loc)) resolve({ ok: false, reason: 'unknown' });
      else if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) resolve({ ok: true });
      else if (res.statusCode === 400) resolve({ ok: false, reason: 'unknown' });
      else resolve({ ok: true });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, reason: 'network' }); });
    req.on('error', () => resolve({ ok: false, reason: 'network' }));
  });
});

ipcMain.handle('rclone:read-config', async () => {
  return await rclone.readConfigContent();
});

ipcMain.handle('rclone:write-config', async (_event, content: string) => {
  return await rclone.writeConfigContent(content);
});

ipcMain.handle('rclone:install-homebrew', async () => {
  return await rclone.installViaHomebrew();
});

ipcMain.handle('ffmpeg:status', () => ffmpeg.status());
ipcMain.handle('ffmpeg:install', async (event) => {
  let lastKey = '';
  return ffmpeg.install((p) => {
    const key = `${p.stage}:${p.percent}`;
    if (key === lastKey || event.sender.isDestroyed()) return;
    lastKey = key; event.sender.send('ffmpeg:install-progress', p);
  });
});

ipcMain.handle('rclone:install-download', async (event) => {
  let lastKey = '';
  return await rclone.installRclone((p) => {
    const key = `${p.stage}:${p.percent}`; // one message per visible change, not one per network chunk
    if (key === lastKey || event.sender.isDestroyed()) return;
    lastKey = key; event.sender.send('rclone:install-progress', p);
  });
});

ipcMain.handle('rclone:install-windows', async () => {
  return await rclone.installForWindows();
});

// Transfers IPC Handlers
ipcMain.handle('rclone:start-transfer', async (_event, { task, settings }) => {
  rclone.startTransfer(task as TransferTask, settings);
  return true;
});

ipcMain.handle('rclone:pause-transfer', async (_event, taskId: string) => {
  rclone.pauseTransfer(taskId);
  return true;
});

ipcMain.handle('rclone:resume-transfer', async (_event, taskId: string) => {
  rclone.resumeTransfer(taskId);
  return true;
});

ipcMain.handle('rclone:cancel-transfer', async (_event, taskId: string) => {
  rclone.cancelTransfer(taskId);
  return true;
});

ipcMain.handle('rclone:get-settings', async () => {
  return rclone.getSettings();
});

ipcMain.handle('rclone:detect-path', async (_event, customPath?: string) => {
  return await rclone.detectRclonePath(customPath);
});

ipcMain.handle('shell:open-path', async (_event, { remote: rem, filePath }: { remote?: string; filePath: string }) => {
  let absPath = filePath;
  if (rem && !path.isAbsolute(filePath)) {
    absPath = path.join(rem === 'Local Mac' ? os.homedir() : rem, filePath);
  }
  await shell.openPath(absPath);
});

ipcMain.handle('shell:open-external', async (_event, url: string) => {
  if (url && (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('mailto:'))) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

// Helper: locate executable binaries across system and package manager paths
function findExecutable(binName: string): string {
  const candidates = [
    `/opt/homebrew/bin/${binName}`,
    `/usr/local/bin/${binName}`,
    `/Library/Frameworks/Python.framework/Versions/3.14/bin/${binName}`,
    `/Library/Frameworks/Python.framework/Versions/3.13/bin/${binName}`,
    `/Library/Frameworks/Python.framework/Versions/3.12/bin/${binName}`,
    `${os.homedir()}/.local/bin/${binName}`,
    `${os.homedir()}/Library/Python/3.14/bin/${binName}`,
    `${os.homedir()}/Library/Python/3.13/bin/${binName}`,
    `${os.homedir()}/Library/Python/3.12/bin/${binName}`,
    `/usr/bin/${binName}`,
    `/bin/${binName}`,
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return binName;
}

// Helper: resolve relative paths for local remotes and clean up any UI prefix
function resolveLocalPath(filePath: string, remote?: string): string {
  const cleaned = filePath || '';
  if (remote && remote.startsWith('/') && !path.isAbsolute(cleaned)) {
    return rclone.sanitizeLocalPath(path.join(remote, cleaned));
  }
  return rclone.sanitizeLocalPath(cleaned);
}

/** One readable line for a failed command: rclone's own last error line instead of "Command failed: /long/path ...". */
function friendlyExecError(e: any): string {
  const lines = String(e?.stderr || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bad = [...lines].reverse().find((l) => /error|failed|denied|quota|not found|no space|forbidden|exceeded/i.test(l)) || lines[lines.length - 1];
  const msg = bad ? bad.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d\s+/, '') : String(e?.message || e).split('\n')[0];
  return msg.slice(0, 300);
}
/** Write the whole error to the log drawer, so the real reason can be read there. */
function logToolError(label: string, e: any) {
  const tail = String(e?.stderr || e?.message || e).trim().split(/\r?\n/).slice(-6).join(' | ').slice(0, 900);
  rclone.log('error', `${label}: ${tail}`);
}

// --- MEDIA + IMAGE CONVERSION (ffmpeg, sips) - local files and cloud files ---
const MEDIA_PRESETS = (inAbs: string, outAbs: string): Record<string, string[]> => ({
  mp4: ['-i', inAbs, '-c:v', 'libx264', '-preset', 'fast', '-crf', '22', '-c:a', 'aac', '-b:a', '192k', '-y', outAbs],
  mp3: ['-i', inAbs, '-vn', '-acodec', 'libmp3lame', '-b:a', '192k', '-y', outAbs],
  web: ['-i', inAbs, '-c:v', 'libx264', '-preset', 'medium', '-crf', '28', '-vf', 'scale=-2:720', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-y', outAbs],
});

const FFMPEG_MISSING = 'ffmpeg-missing';
const asConversionError = (e: any, tool: string) => {
  logToolError('המרה נכשלה', e);
  return e?.code === 'ENOENT' && tool === 'ffmpeg' ? FFMPEG_MISSING : friendlyExecError(e);
};

async function runMediaConvert(inAbs: string, outAbs: string, preset: string): Promise<void> {
  const args = MEDIA_PRESETS(inAbs, outAbs)[preset];
  if (!args) throw new Error('Unknown preset');
  await execFileAsync(ffmpeg.path(), args, { timeout: 600000 });
}

async function runImageConvert(inAbs: string, outAbs: string, fmt: 'jpeg' | 'png'): Promise<void> {
  if (process.platform === 'darwin') {
    await execFileAsync('/usr/bin/sips', ['-s', 'format', fmt, inAbs, '--out', outAbs], { timeout: 120000 });
  } else {
    await execFileAsync(ffmpeg.path(), ['-y', '-i', inAbs, outAbs], { timeout: 120000 });
  }
}

/**
 * Cloud file: download to a private temp folder, convert there, upload the result next to the original, clean up.
 * Temp file names are plain ASCII, so odd characters in the real name can never reach a command.
 */
async function convertCloudFile(
  rem: string,
  cloudIn: string,
  cloudOut: string,
  convert: (localIn: string, localOut: string) => Promise<void>,
  outExt: string,
): Promise<void> {
  const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'reclone-convert-'));
  try {
    const src = rclone.cleanCloudPath(cloudIn);
    const dst = rclone.cleanCloudPath(cloudOut);
    const localIn = path.join(tmp, 'input' + path.extname(src));
    const localOut = path.join(tmp, 'output' + outExt);
    await execFileAsync(rclonePath, ['copyto', `${rem}:${src}`, localIn], { env: process.env, timeout: 900000 });
    await convert(localIn, localOut);
    await execFileAsync(rclonePath, ['copyto', localOut, `${rem}:${dst}`], { env: process.env, timeout: 900000 });
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

ipcMain.handle('media:convert', async (_event, { inputPath, outputPath, preset, remote: rem }: { inputPath: string; outputPath: string; preset: 'mp4' | 'mp3' | 'web'; remote?: string }) => {
  if (!MEDIA_PRESETS('', '')[preset]) return { success: false, error: 'Unknown preset' };
  try {
    if (!rem || rclone.isLocalRemote(rem)) {
      await runMediaConvert(resolveLocalPath(inputPath, rem), resolveLocalPath(outputPath, rem), preset);
    } else {
      await convertCloudFile(rem, inputPath, outputPath, (i, o) => runMediaConvert(i, o, preset), preset === 'mp3' ? '.mp3' : '.mp4');
    }
    if (Notification.isSupported()) new Notification({ title: 'המרת מדיה הושלמה!', body: path.basename(outputPath) }).show();
    return { success: true };
  } catch (e: any) {
    return { success: false, error: asConversionError(e, 'ffmpeg') };
  }
});

ipcMain.handle('image:convert', async (_event, { inputPath, targetFormat, remote: rem }: { inputPath: string; targetFormat: 'jpeg' | 'png'; remote?: string }) => {
  if (targetFormat !== 'jpeg' && targetFormat !== 'png') return { success: false, error: 'Unknown format' };
  const outExt = targetFormat === 'jpeg' ? '.jpg' : '.png';
  try {
    if (!rem || rclone.isLocalRemote(rem)) {
      const inAbs = resolveLocalPath(inputPath, rem);
      let outAbs = inAbs.replace(/\.[^.\\/]+$/, '') + outExt;
      if (outAbs === inAbs) outAbs = inAbs.replace(/\.[^.\\/]+$/, '') + `_converted${outExt}`;
      await runImageConvert(inAbs, outAbs, targetFormat);
      if (Notification.isSupported()) new Notification({ title: 'המרת תמונה הושלמה!', body: path.basename(outAbs) }).show();
      return { success: true, outputPath: outAbs };
    }
    // cloud: the converted picture is uploaded next to the original
    const src = rclone.cleanCloudPath(inputPath);
    let dst = src.replace(/\.[^./]+$/, '') + outExt;
    if (dst === src) dst = src.replace(/\.[^./]+$/, '') + `_converted${outExt}`;
    await convertCloudFile(rem, src, dst, (i, o) => runImageConvert(i, o, targetFormat), outExt);
    if (Notification.isSupported()) new Notification({ title: 'המרת תמונה בענן הושלמה!', body: path.basename(dst) }).show();
    return { success: true, outputPath: dst };
  } catch (e: any) {
    return { success: false, error: asConversionError(e, process.platform === 'darwin' ? 'sips' : 'ffmpeg') };
  }
});

// --- ARCHIVE COMPRESSION (zip) - supports local + remote cloud storages ---
ipcMain.handle('archive:compress', async (_event, { sourcePath, outputPath, remote: rem }: { sourcePath: string; outputPath: string; remote?: string }) => {
  let tmpToClean = '';
  const isLocal = !rem || rem === 'Local Mac' || rem === 'Local PC' || rem === 'local' || rem === '' || rem.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rem);
  try {
    if (isLocal) {
      // Local compression
      const srcAbs = resolveLocalPath(sourcePath, rem);
      const outAbs = resolveLocalPath(outputPath, rem);
      if (process.platform === 'win32') {
        await psRun('Compress-Archive -LiteralPath $env:RC_SRC -DestinationPath $env:RC_DST -Force', { RC_SRC: srcAbs, RC_DST: outAbs }, 300000);
      } else {
        const basename = path.basename(srcAbs);
        const parentDir = path.dirname(srcAbs);
        await execFileAsync('zip', ['-r', '-q', outAbs, basename], { cwd: parentDir, timeout: 300000 });
      }
      if (Notification.isSupported()) {
        new Notification({ title: 'דחיסת ארכיון הושלמה!', body: path.basename(outAbs) }).show();
      }
      return { success: true };
    } else {
      // Cloud remote (e.g. Google Drive): download to temp -> compress -> upload directly to cloud remote
      const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
      const folderName = path.basename(sourcePath.replace(/\/+$/, '')) || 'archive';
      const tmpDir = path.join(app.getPath('temp'), `reclone-zip-${Date.now()}`);
      tmpToClean = tmpDir;
      const downloadDir = path.join(tmpDir, folderName);
      const zipPath = path.join(tmpDir, `${folderName}.zip`);

      fs.mkdirSync(tmpDir, { recursive: true });
      const cleanSrc = sourcePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const cleanOut = outputPath.replace(/\\/g, '/').replace(/^\/+/, '');

      // A folder is zipped as a folder; a single file is zipped as just that file (no extra folder around it).
      let isDirSource = true;
      try {
        const { stdout } = await execFileAsync(rclonePath, ['lsjson', '--stat', `${rem}:${cleanSrc}`], { env: process.env, timeout: 120000 });
        isDirSource = !!JSON.parse(stdout).IsDir;
      } catch { /* cannot tell (e.g. the top folder): treat it as a folder */ }

      if (isDirSource) {
        fs.mkdirSync(downloadDir, { recursive: true });
        await execFileAsync(rclonePath, ['copy', `${rem}:${cleanSrc}`, downloadDir], { env: process.env, timeout: 600000 });
        if (process.platform === 'win32') {
          await psRun('Compress-Archive -LiteralPath $env:RC_SRC -DestinationPath $env:RC_DST -Force', { RC_SRC: downloadDir, RC_DST: zipPath }, 300000);
        } else {
          await execFileAsync('zip', ['-r', '-q', zipPath, folderName], { cwd: tmpDir, timeout: 300000 });
        }
      } else {
        const localFile = path.join(tmpDir, folderName);
        await execFileAsync(rclonePath, ['copyto', `${rem}:${cleanSrc}`, localFile], { env: process.env, timeout: 600000 });
        if (process.platform === 'win32') {
          await psRun('Compress-Archive -LiteralPath $env:RC_SRC -DestinationPath $env:RC_DST -Force', { RC_SRC: localFile, RC_DST: zipPath }, 300000);
        } else {
          await execFileAsync('zip', ['-q', zipPath, folderName], { cwd: tmpDir, timeout: 300000 });
        }
      }

      // Upload zip archive directly back to the cloud remote
      await execFileAsync(rclonePath, ['copyto', zipPath, `${rem}:${cleanOut}`], { env: process.env, timeout: 600000 });

      // Clean up temp workspace
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

      if (Notification.isSupported()) {
        new Notification({ title: 'דחיסת ארכיון מענן הושלמה!', body: `${path.basename(cleanOut)} נוצר ישירות ב-${rem}` }).show();
      }
      return { success: true };
    }
  } catch (e: any) {
    logToolError('דחיסה נכשלה', e);
    return { success: false, error: friendlyExecError(e) };
  } finally {
    if (tmpToClean) { try { fs.rmSync(tmpToClean, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
});

// --- ARCHIVE EXTRACTION (supports local + remote cloud storages) ---
ipcMain.handle('archive:extract', async (_event, { archivePath, destDir, remote: rem }: { archivePath: string; destDir: string; remote?: string }) => {
  let tmpToClean = '';
  const isLocal = !rem || rem === 'Local Mac' || rem === 'Local PC' || rem === 'local' || rem === '' || rem.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rem);
  try {
    if (isLocal) {
      const arcAbs = resolveLocalPath(archivePath, rem);
      const dstAbs = resolveLocalPath(destDir, rem);
      const ext = path.extname(arcAbs).toLowerCase();

      if (!fs.existsSync(dstAbs)) {
        fs.mkdirSync(dstAbs, { recursive: true });
      }
      if (ext === '.zip') {
        if (process.platform === 'win32') {
          await psRun('Expand-Archive -LiteralPath $env:RC_SRC -DestinationPath $env:RC_DST -Force', { RC_SRC: arcAbs, RC_DST: dstAbs }, 300000);
        } else {
          await execFileAsync('unzip', ['-o', '-q', arcAbs, '-d', dstAbs], { timeout: 300000 });
        }
      } else if (ext === '.7z') {
        await execFileAsync('7z', ['x', arcAbs, `-o${dstAbs}`, '-y'], { timeout: 300000 });
      } else if (ext === '.rar') {
        await execFileAsync('unrar', ['x', arcAbs, dstAbs + path.sep, '-y'], { timeout: 300000 });
      } else if (ext === '.tar' || arcAbs.endsWith('.tar.gz') || ext === '.tgz') {
        await execFileAsync('tar', ['-xf', arcAbs, '-C', dstAbs], { timeout: 300000 });
      } else {
        return { success: false, error: `Unsupported archive format: ${ext}` };
      }
      if (Notification.isSupported()) {
        new Notification({
          title: 'חילוץ ארכיון הושלם!',
          body: path.basename(arcAbs),
        }).show();
      }
      return { success: true };
    } else {
      // Cloud extraction: download archive to temp, extract, upload back to remote
      const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
      const tmpDir = path.join(app.getPath('temp'), `reclone-extract-${Date.now()}`);
      tmpToClean = tmpDir;
      const cleanArc = archivePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const cleanDst = destDir.replace(/\\/g, '/').replace(/^\/+/, '');
      const arcFile = path.join(tmpDir, path.basename(cleanArc));
      const extractedDir = path.join(tmpDir, 'extracted');

      fs.mkdirSync(extractedDir, { recursive: true });

      // Download archive from cloud
      await execFileAsync(rclonePath, ['copyto', `${rem}:${cleanArc}`, arcFile], { env: process.env, timeout: 600000 });

      const ext = path.extname(arcFile).toLowerCase();
      if (ext === '.zip') {
        if (process.platform === 'win32') {
          await psRun('Expand-Archive -LiteralPath $env:RC_SRC -DestinationPath $env:RC_DST -Force', { RC_SRC: arcFile, RC_DST: extractedDir }, 300000);
        } else {
          await execFileAsync('unzip', ['-o', '-q', arcFile, '-d', extractedDir], { timeout: 300000 });
        }
      } else {
        await execFileAsync('tar', ['-xf', arcFile, '-C', extractedDir], { timeout: 300000 });
      }

      // Upload extracted content to cloud remote destination
      await execFileAsync(rclonePath, ['copy', extractedDir, `${rem}:${cleanDst}`], { env: process.env, timeout: 600000 });

      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

      if (Notification.isSupported()) {
        new Notification({
          title: 'חילוץ ארכיון בענן הושלם!',
          body: `${path.basename(cleanArc)} חולץ בהצלחה ב-${rem}`,
        }).show();
      }
      return { success: true };
    }
  } catch (e: any) {
    logToolError('חילוץ נכשל', e);
    return { success: false, error: friendlyExecError(e) };
  } finally {
    if (tmpToClean) { try { fs.rmSync(tmpToClean, { recursive: true, force: true }); } catch { /* best effort */ } }
  }
});

// --- HASH CHECKSUM (MD5 & SHA-256) ---
ipcMain.handle('file:checksum', async (_event, { filePath, algorithm, remote: rem }: { filePath: string; algorithm: 'md5' | 'sha256'; remote?: string }) => {
  const absPath = resolveLocalPath(filePath, rem);
  try {
    if (!fs.existsSync(absPath)) return { success: false, error: 'הקובץ אינו קיים' };
    const crypto = await import('crypto');
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(absPath);
    return new Promise((resolve) => {
      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve({ success: true, hash: hash.digest('hex'), algorithm }));
      stream.on('error', (err) => resolve({ success: false, error: err.message }));
    });
  } catch (e: any) {
    return { success: false, error: e.message || String(e) };
  }
});

// --- GET INFO / METADATA ---
ipcMain.handle('file:metadata', async (_event, { filePath, remote: rem }: { filePath: string; remote?: string }) => {
  const isLocal = !rem || rem === 'Local Mac' || rem === 'local' || rem.startsWith('/');

  if (!isLocal) {
    try {
      const sizeInfo = await rclone.getPathSize(rem, filePath);
      const cleanName = filePath.split('/').filter(Boolean).pop() || filePath || rem;
      return {
        success: true,
        metadata: {
          path: `${rem}:${filePath}`,
          name: cleanName,
          isDir: true,
          size: sizeInfo.bytes,
          fileCount: sizeInfo.count,
          dirCount: 0,
          created: undefined,
          modified: undefined,
          permissions: 'Remote Storage',
        },
      };
    } catch (e: any) {
      return { success: false, error: e.message || String(e) };
    }
  }

  const absPath = resolveLocalPath(filePath, rem);
  try {
    if (!fs.existsSync(absPath)) return { success: false, error: 'הפריט לא נמצא' };
    const stat = fs.statSync(absPath);
    let totalFiles = 0;
    let totalDirs = 0;
    let totalSize = stat.size;

    if (stat.isDirectory()) {
      const walk = (dir: string) => {
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const p = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              totalDirs++;
              walk(p);
            } else if (ent.isFile()) {
              totalFiles++;
              try { totalSize += fs.statSync(p).size; } catch {}
            }
          }
        } catch {}
      };
      walk(absPath);
    }

    return {
      success: true,
      metadata: {
        path: absPath,
        name: path.basename(absPath),
        isDir: stat.isDirectory(),
        size: totalSize,
        fileCount: totalFiles,
        dirCount: totalDirs,
        created: stat.birthtime,
        modified: stat.mtime,
        accessed: stat.atime,
        permissions: (stat.mode & 0o777).toString(8),
      },
    };
  } catch (e: any) {
    return { success: false, error: e.message || String(e) };
  }
});

// --- MOVE MULTIPLE ITEMS (for New Folder with Selection) ---
ipcMain.handle('file:move-items', async (_event, { sourcePaths, targetDir, remote: rem }: { sourcePaths: string[]; targetDir: string; remote?: string }) => {
  const dstAbs = resolveLocalPath(targetDir, rem);
  try {
    if (!fs.existsSync(dstAbs)) fs.mkdirSync(dstAbs, { recursive: true });
    for (const src of sourcePaths) {
      const srcAbs = resolveLocalPath(src, rem);
      if (fs.existsSync(srcAbs)) {
        const destFile = path.join(dstAbs, path.basename(srcAbs));
        fs.renameSync(srcAbs, destFile);
      }
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e.message || String(e) };
  }
});

// --- DUPLICATE FINDER ---
ipcMain.handle('file:find-duplicates', async (_event, { dirPath, remote: rem }: { dirPath: string; remote?: string }) => {
  const targetDir = resolveLocalPath(dirPath, rem);
  try {
    if (!fs.existsSync(targetDir)) return { success: false, error: 'התיקייה לא קיימת' };
    const crypto = await import('crypto');
    const sizeMap = new Map<number, string[]>();

    const scan = (curr: string) => {
      try {
        const entries = fs.readdirSync(curr, { withFileTypes: true });
        for (const ent of entries) {
          const p = path.join(curr, ent.name);
          if (ent.isDirectory()) {
            scan(p);
          } else if (ent.isFile()) {
            try {
              const s = fs.statSync(p).size;
              if (s > 0) {
                const list = sizeMap.get(s) || [];
                list.push(p);
                sizeMap.set(s, list);
              }
            } catch {}
          }
        }
      } catch {}
    };
    scan(targetDir);

    const duplicateGroups: Array<{ hash: string; size: number; files: string[] }> = [];

    for (const [size, files] of sizeMap.entries()) {
      if (files.length > 1) {
        const hashMap = new Map<string, string[]>();
        for (const f of files) {
          try {
            // Hash the WHOLE file (not just the first MB): the result is used to decide what can be deleted.
            const h = await new Promise<string>((resolve, reject) => {
              const hash = crypto.createHash('sha256');
              const stream = fs.createReadStream(f);
              stream.on('data', (d) => hash.update(d));
              stream.on('end', () => resolve(hash.digest('hex')));
              stream.on('error', reject);
            });
            const hList = hashMap.get(h) || [];
            hList.push(f);
            hashMap.set(h, hList);
          } catch {}
        }

        for (const [h, matchingFiles] of hashMap.entries()) {
          if (matchingFiles.length > 1) {
            duplicateGroups.push({ hash: h, size, files: matchingFiles });
          }
        }
      }
    }

    return { success: true, duplicates: duplicateGroups };
  } catch (e: any) {
    return { success: false, error: e.message || String(e) };
  }
});

const THUMB_CACHE_DIR = path.join(os.tmpdir(), 'reclone_thumbs');
try {
  if (!fs.existsSync(THUMB_CACHE_DIR)) {
    fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });
  }
} catch {}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
const PDF_EXTS = new Set(['.pdf']);

function runCommandAsync(file: string, args: string[], timeoutMs = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs }, (err) => {
      resolve(!err);
    });
  });
}

// Thumbnail: resolve local or remote file path to a protocol or preview URL
ipcMain.handle('rclone:get-thumbnail-url', async (_event, { remote, filePath, fileId }: { remote: string; filePath: string; fileId?: string }) => {
  const isLocal = remote === 'Local Mac' || remote.startsWith('/');

  // --- LOCAL FILES ---
  if (isLocal) {
    const absPath = path.isAbsolute(filePath)
      ? filePath
      : path.join(remote === 'Local Mac' ? os.homedir() : remote, filePath);

    try {
      const stat = await fs.promises.stat(absPath);
      if (stat.isDirectory()) return null;

      const ext = path.extname(absPath).toLowerCase();

      // 1. Direct web-supported image formats
      if (IMAGE_EXTS.has(ext)) {
        return `local-resource://${encodeURIComponent(absPath)}`;
      }

      // Cache key based on path & mtime
      const hash = crypto.createHash('md5').update(`${absPath}:${stat.mtimeMs}`).digest('hex');

      // 2. Videos (.mp4, .mov, .m4v, .webm, etc.)
      if (VIDEO_EXTS.has(ext)) {
        const cachedJpg = path.join(THUMB_CACHE_DIR, `video_${hash}.jpg`);
        if (fs.existsSync(cachedJpg)) {
          return `local-resource://${encodeURIComponent(cachedJpg)}`;
        }

        // Try ffmpeg poster frame extraction (try 1s, fallback to 0s)
        let ok = await runCommandAsync(ffmpeg.path(), [
          '-y', '-ss', '00:00:01', '-i', absPath, '-vframes', '1', '-vf', 'scale=320:-1', '-update', '1', cachedJpg
        ]);

        if (!ok) {
          ok = await runCommandAsync(ffmpeg.path(), [
            '-y', '-ss', '00:00:00', '-i', absPath, '-vframes', '1', '-vf', 'scale=320:-1', '-update', '1', cachedJpg
          ]);
        }

        // Fallback to macOS qlmanage if ffmpeg is unavailable or fails
        if (!ok && process.platform === 'darwin') {
          const qlOk = await runCommandAsync('/usr/bin/qlmanage', ['-t', '-s', '320', '-o', THUMB_CACHE_DIR, absPath]);
          if (qlOk) {
            const qlGenerated = path.join(THUMB_CACHE_DIR, `${path.basename(absPath)}.png`);
            if (fs.existsSync(qlGenerated)) {
              try {
                await fs.promises.rename(qlGenerated, cachedJpg);
                ok = true;
              } catch {
                return `local-resource://${encodeURIComponent(qlGenerated)}`;
              }
            }
          }
        }

        if (ok && fs.existsSync(cachedJpg)) {
          return `local-resource://${encodeURIComponent(cachedJpg)}`;
        }
        return null;
      }

      // 3. PDFs (.pdf) -> first page preview using macOS qlmanage
      if (PDF_EXTS.has(ext)) {
        const cachedPdfThumb = path.join(THUMB_CACHE_DIR, `pdf_${hash}.png`);
        if (fs.existsSync(cachedPdfThumb)) {
          return `local-resource://${encodeURIComponent(cachedPdfThumb)}`;
        }

        if (process.platform === 'darwin') {
          const qlOk = await runCommandAsync('/usr/bin/qlmanage', ['-t', '-s', '320', '-o', THUMB_CACHE_DIR, absPath]);
          if (qlOk) {
            const qlGenerated = path.join(THUMB_CACHE_DIR, `${path.basename(absPath)}.png`);
            if (fs.existsSync(qlGenerated)) {
              try {
                await fs.promises.rename(qlGenerated, cachedPdfThumb);
                return `local-resource://${encodeURIComponent(cachedPdfThumb)}`;
              } catch {
                return `local-resource://${encodeURIComponent(qlGenerated)}`;
              }
            }
          }
        }
        return null;
      }

      // 4. Apple HEIC / HEIF images
      if (ext === '.heic' || ext === '.heif') {
        const cachedHeic = path.join(THUMB_CACHE_DIR, `heic_${hash}.jpg`);
        if (fs.existsSync(cachedHeic)) {
          return `local-resource://${encodeURIComponent(cachedHeic)}`;
        }
        if (process.platform === 'darwin') {
          const ok = await runCommandAsync('/usr/bin/sips', ['-s', 'format', 'jpeg', absPath, '--out', cachedHeic]);
          if (ok && fs.existsSync(cachedHeic)) {
            return `local-resource://${encodeURIComponent(cachedHeic)}`;
          }
        }
        return null;
      }

      return null;
    } catch {
      return null;
    }
  }

  // --- CLOUD / REMOTE FILES (e.g. Google Drive) ---
  const cloudKey = fileId
    ? `cloud_${fileId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    : `cloud_${crypto.createHash('md5').update(`${remote}:${filePath}`).digest('hex')}`;
  const cloudCachedJpg = path.join(THUMB_CACHE_DIR, `${cloudKey}.jpg`);

  if (fs.existsSync(cloudCachedJpg)) {
    return `local-resource://${encodeURIComponent(cloudCachedJpg)}`;
  }

  try {
    const remoteConf = await rclone.getRemoteConfig(remote);
    if (remoteConf && remoteConf.type === 'drive') {
      let accessToken = '';
      if (remoteConf.token) {
        try {
          const parsed = JSON.parse(remoteConf.token);
          accessToken = parsed.access_token || '';
        } catch {}
      }

      let targetId = fileId ? fileId.split('\t')[0].trim() : undefined;
      if (!targetId && remote && filePath) {
        try {
          const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
          const { stdout } = await execFileAsync(rclonePath, ['lsjson', `${remote}:${filePath}`], { env: process.env });
          const items = JSON.parse(stdout);
          if (items && items[0]?.ID) targetId = items[0].ID.split('\t')[0].trim();
        } catch {}
      }

      if (targetId && accessToken) {
        try {
          const apiRes = await fetch(`https://www.googleapis.com/drive/v3/files/${targetId}?fields=id,thumbnailLink`, {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (apiRes.ok) {
            const data = (await apiRes.json()) as any;
            if (data.thumbnailLink) {
              const highRes = data.thumbnailLink.replace(/=s\d+/, '=s320');
              // Download and cache locally for instant access & offline use
              try {
                const imgRes = await fetch(highRes);
                if (imgRes.ok) {
                  const buf = Buffer.from(await imgRes.arrayBuffer());
                  await fs.promises.writeFile(cloudCachedJpg, buf);
                  return `local-resource://${encodeURIComponent(cloudCachedJpg)}`;
                }
              } catch {}
              return highRes;
            }
          }
        } catch {}
      }
    }

    // Direct image copy cache fallback for other cloud providers
    const ext = path.extname(filePath).toLowerCase();
    if (IMAGE_EXTS.has(ext)) {
      const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
      const ok = await runCommandAsync(rclonePath, ['copyto', `${remote}:${filePath}`, cloudCachedJpg], 6000);
      if (ok && fs.existsSync(cloudCachedJpg)) {
        return `local-resource://${encodeURIComponent(cloudCachedJpg)}`;
      }
    }
  } catch {}

  return null;
});
// --- QUICK PREVIEW (Space) ---
const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
function mimeOf(p: string) { return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'; }

const PREVIEW_DIR = path.join(os.tmpdir(), 'reclone-preview');
const PV = {
  image: new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']),
  convert: new Set(['.heic', '.heif', '.tif', '.tiff', '.cr2', '.cr3', '.nef', '.arw', '.dng', '.raf', '.orf', '.rw2', '.psd']),
  video: new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.ogv']),
  audio: new Set(['.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus']),
  pdf: new Set(['.pdf']),
  text: new Set(['.txt', '.md', '.json', '.csv', '.tsv', '.log', '.xml', '.yaml', '.yml', '.ini', '.conf', '.cfg', '.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs', '.html', '.css', '.sh', '.java', '.c', '.cpp', '.h', '.swift', '.php', '.rb', '.sql', '.srt', '.vtt', '.env.example']),
};
/** Biggest file copied from the cloud just to look at it. Bigger ones are offered as "open" instead. */
const CLOUD_PREVIEW_MAX = { image: 60e6, convert: 120e6, video: 400e6, audio: 120e6, pdf: 80e6, text: 4e6 } as const;
type PreviewKind = keyof typeof CLOUD_PREVIEW_MAX;
const kindOfExt = (ext: string): PreviewKind | null => (Object.keys(PV) as PreviewKind[]).find((k) => PV[k].has(ext)) ?? null;
const resUrl = (p: string) => `local-resource://${encodeURIComponent(p)}`;

ipcMain.handle('preview:get', async (_event, { remote, filePath, size }: { remote: string; filePath: string; size?: number }) => {
  const ext = path.extname(filePath).toLowerCase();
  const kind = kindOfExt(ext);
  if (!kind) return { kind: 'none' as const };
  const isLocal = remote === 'Local Mac' || remote.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(remote) || ['local', 'Local PC', 'Local Disk', ''].includes(remote);
  let abs: string;
  try {
    await fs.promises.mkdir(PREVIEW_DIR, { recursive: true });
    if (isLocal) {
      abs = path.isAbsolute(filePath) ? filePath : path.join(os.homedir(), filePath);
    } else {
      // video, sound, PDF and pictures are streamed (playback starts at once, any size); the rest is copied first
      if (kind === 'video' || kind === 'audio' || kind === 'pdf' || kind === 'image') {
        const target = await rclone.streamTarget(remote, filePath);
        if (target) return { kind, url: `reclone-stream://file/?r=${encodeURIComponent(remote)}&p=${encodeURIComponent(filePath)}` };
      }
      if ((size ?? 0) > CLOUD_PREVIEW_MAX[kind]) return { kind, tooBig: true };
      const key = crypto.createHash('md5').update(`${remote}:${filePath}:${size ?? ''}`).digest('hex');
      abs = path.join(PREVIEW_DIR, `${key}${ext}`);
      if (!fs.existsSync(abs)) {
        const rclonePath = rclone.getRcloneInfo().rclonePath || 'rclone';
        const part = `${abs}.part`;
        await execFileAsync(rclonePath, ['copyto', `${remote}:${filePath}`, part], { env: process.env, maxBuffer: 1 << 20 });
        await fs.promises.rename(part, abs);
      }
    }
    if (kind === 'text') {
      const fh = await fs.promises.open(abs, 'r');
      try {
        const buf = Buffer.alloc(256 * 1024);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        const st = await fh.stat();
        return { kind, text: buf.subarray(0, bytesRead).toString('utf8'), truncated: st.size > bytesRead };
      } finally { await fh.close(); }
    }
    if (kind === 'convert') {
      // camera RAW, HEIC, TIFF, PSD: a JPEG made by the system (macOS sips), cached by path and date
      if (process.platform !== 'darwin') return { kind, unsupported: true };
      const st = await fs.promises.stat(abs);
      const out = path.join(PREVIEW_DIR, crypto.createHash('md5').update(`${abs}:${st.mtimeMs}`).digest('hex') + '.jpg');
      if (!fs.existsSync(out)) await execFileAsync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '2400', abs, '--out', out]);
      return { kind: 'image' as const, url: resUrl(out) };
    }
    return { kind, url: resUrl(abs) };
  } catch (err: any) {
    return { kind, error: friendlyExecError(err) };
  }
});

// --- AUTO-UPDATE via electron-updater ---
function setupAutoUpdater() {
  try {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'shalom202770',
      repo: 'reclone-pro',
    });
  } catch (e) {
    console.error('Failed to setFeedURL on autoUpdater:', e);
  }

  // Both manual and background checks download automatically; the renderer
  // presents a single restart/install action once the package is ready.
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  try {
    autoUpdater.logger = console;
  } catch {}

  autoUpdater.on('checking-for-update', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', { status: 'checking' });
    }
  });

  autoUpdater.on('update-available', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'downloading',
        version: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : '',
        releaseName: info.releaseName || '',
        percent: 0,
      });
    }
  });

  autoUpdater.on('update-not-available', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'up-to-date',
        version: info?.version || app.getVersion(),
      });
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'downloading',
        percent: Math.round(progress.percent),
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total,
      });
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'downloaded',
        version: info.version,
      });
    }
    if (Notification.isSupported()) {
      new Notification({
        title: 'עדכון מוכן להתקנה! 🚀',
        body: `גרסה ${info.version} הורדה בהצלחה. לחץ כדי להפעיל מחדש ולהחיל את העדכון.`,
      }).show();
    }
  });

  autoUpdater.on('error', (err) => {
    console.error('autoUpdater error event:', err);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'error',
        error: err?.message || String(err),
      });
    }
  });
}

// IPC: Check for updates via electron-updater (with dev-mode GitHub API fallback)
ipcMain.handle('app:check-for-updates', async () => {
  try {
    if (!app.isPackaged) {
      // In development mode, autoUpdater skips unpackaged apps.
      // Fetch latest release from GitHub API directly so updates can be tested!
      try {
        const httpsModule = await import('https');
        const options = {
          hostname: 'api.github.com',
          path: '/repos/shalom202770/reclone-pro/releases/latest',
          headers: { 'User-Agent': 'ReclonePro-Desktop' },
        };
        const rawData: string = await new Promise((resolve, reject) => {
          httpsModule.get(options, (res) => {
            let data = '';
            res.on('data', (c) => { data += c; });
            res.on('end', () => resolve(data));
          }).on('error', reject);
        });
        const release = JSON.parse(rawData);
        if (release && release.tag_name) {
          const latestVer = release.tag_name.replace(/^v/, '');
          const currentVer = app.getVersion();
          if (latestVer !== currentVer) {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('updater:status', {
                status: 'available',
                version: latestVer,
                releaseNotes: release.body || '',
                releaseName: release.name || '',
              });
            }
            return { success: true, currentVersion: currentVer, availableVersion: latestVer };
          } else {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('updater:status', {
                status: 'up-to-date',
                version: currentVer,
              });
            }
            return { success: true, currentVersion: currentVer };
          }
        }
      } catch (devErr: any) {
        console.log('Dev update check fallback notice:', devErr?.message);
      }
    }

    const result = await autoUpdater.checkForUpdates();
    return { success: true, currentVersion: app.getVersion(), updateInfo: result?.updateInfo };
  } catch (e: any) {
    console.error('Check for updates error:', e);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'error',
        error: e.message || String(e),
      });
    }
    return { success: false, currentVersion: app.getVersion(), error: e.message };
  }
});

// IPC: Download the available update in the background
ipcMain.handle('app:download-update', async () => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', { status: 'downloading', percent: 0 });
    }
    await autoUpdater.downloadUpdate();
    return { success: true };
  } catch (e: any) {
    console.error('Download update error:', e);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', {
        status: 'error',
        error: e.message || String(e),
      });
    }
    return { success: false, error: e.message };
  }
});

// IPC: Quit and install the downloaded update immediately
ipcMain.on('app:install-update', () => {
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
});

// Native Upload File/Folder Dialogs
ipcMain.handle('dialog:pick-files-for-upload', async () => {
  if (!mainWindow) return [];
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'בחר קבצים להעלאה (Select Files to Upload)',
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return [];
  }
  return res.filePaths.map((fp) => {
    try {
      const stat = fs.statSync(fp);
      return {
        path: fp,
        name: path.basename(fp),
        size: stat.size,
        isDir: false,
      };
    } catch {
      return {
        path: fp,
        name: path.basename(fp),
        size: 0,
        isDir: false,
      };
    }
  });
});

ipcMain.handle('dialog:pick-folder-for-upload', async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'בחר תיקייה להעלאה (Select Folder to Upload)',
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return null;
  }
  const folderPath = res.filePaths[0];
  try {
    const stat = fs.statSync(folderPath);
    return {
      path: folderPath,
      name: path.basename(folderPath),
      size: 0,
      isDir: true,
    };
  } catch {
    return {
      path: folderPath,
      name: path.basename(folderPath),
      size: 0,
      isDir: true,
    };
  }
});

app.whenReady().then(async () => {
  try {
    rclone.setUserDataPath(app.getPath('userData'));
    await rclone.detectRclonePath(); // a missing Rclone is offered for download by the window, never installed silently
  } catch {}
  rclone.startEngine(); // warm up the background engine so the first folder opens fast

  // temp folders of zip / extract / convert jobs that were interrupted (app closed in the middle): remove the old ones
  try {
    const tmpRoot = app.getPath('temp');
    for (const name of fs.readdirSync(tmpRoot)) {
      if (!/^reclone-(zip|extract|convert)-/.test(name)) continue;
      const full = path.join(tmpRoot, name);
      if (Date.now() - fs.statSync(full).mtimeMs > 24 * 3600 * 1000) fs.rmSync(full, { recursive: true, force: true });
    }
  } catch { /* cleaning is best effort */ }
  try { fs.rmSync(PREVIEW_DIR, { recursive: true, force: true }); } catch { /* left from a crash */ }

  // Initialize auto-updater (electron-updater)
  setupAutoUpdater();

  // Background automatic check 5s after launch
  setTimeout(() => {
    if (app.isPackaged) {
      autoUpdater.checkForUpdates().catch((err) => {
        console.log('Background update check notice:', err?.message);
      });
    }
  }, 5000);

  // Periodic background check every 4 hours
  setInterval(() => {
    if (app.isPackaged) {
      autoUpdater.checkForUpdates().catch((err) => {
        console.log('Periodic background update check notice:', err?.message);
      });
    }
  }, 4 * 60 * 60 * 1000);

  // Register protocol handler for local file access with safe URL conversion
  // Cloud files read through the engine (rclone rcd --rc-serve). The password is added here, it never reaches the page.
  protocol.handle('reclone-stream', async (request) => {
    try {
      const u = new URL(request.url);
      const remote = u.searchParams.get('r') || ''; const filePath = u.searchParams.get('p') || '';
      const target = await rclone.streamTarget(remote, filePath);
      if (!target) return new Response(null, { status: 503 });
      const headers: Record<string, string> = { Authorization: target.authorization };
      const range = request.headers.get('range');
      if (range) headers.Range = range;
      const res = await net.fetch(target.url, { headers });
      const out = new Headers(res.headers);
      if (!out.get('content-type') || out.get('content-type') === 'application/octet-stream') out.set('Content-Type', mimeOf(filePath));
      out.set('Accept-Ranges', 'bytes');
      return new Response(res.body, { status: res.status, headers: out });
    } catch {
      return new Response(null, { status: 502 });
    }
  });

  // Serves local files to the window. Byte ranges are answered so videos can be scrubbed (seeking) in the preview.
  protocol.handle('local-resource', async (request) => {
    const raw = request.url.replace('local-resource://', '');
    const filePath = decodeURIComponent(raw);
    const range = request.headers.get('range');
    if (!range) return net.fetch(pathToFileURL(filePath).toString());
    try {
      const { size } = await fs.promises.stat(filePath);
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : size - 1;
      if (m && !m[1] && m[2]) { start = Math.max(0, size - Number(m[2])); end = size - 1; } // "bytes=-500": the last 500 bytes
      end = Math.min(end, size - 1);
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      const body = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as unknown as ReadableStream;
      return new Response(body, {
        status: 206,
        headers: {
          'Content-Type': mimeOf(filePath), 'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`,
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  createWindow();
});

app.on('before-quit', () => {
  rclone.stopEngine();
  try { fs.rmSync(PREVIEW_DIR, { recursive: true, force: true }); } catch { /* cloud files copied only to be looked at */ }
});

ipcMain.handle('theme:set', (_event, mode: 'dark' | 'light' | 'auto') => {
  // makes the macOS glass and the window frame follow the chosen look
  nativeTheme.themeSource = mode === 'auto' ? 'system' : mode === 'light' ? 'light' : 'dark';
  return true;
});

ipcMain.handle('engine:set-enabled', (_event, on: boolean) => { rclone.setEngineEnabled(!!on); return true; });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
