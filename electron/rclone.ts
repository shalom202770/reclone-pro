import { spawn, exec, execFile } from 'child_process';
import { RcdEngine, RcdUnavailable } from './rcd';
import { buildBwLimit, type BwSchedule } from './bwlimit';
import fs from 'fs';
import path from 'path';
import os from 'os';
import https from 'https';
import extractZip from 'extract-zip';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import type { RcloneItem, RemoteInfo, RemoteStorageInfo, SyncFilters, SyncMode, SyncPreview, TransferTask, TransferSubFile } from '../src/types';

// Prepend macOS package manager paths to process.env.PATH so rclone & brew are always detected
const systemPaths = [
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
  '/usr/local/bin',
  `${os.homedir()}/.local/bin`,
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
];
process.env.PATH = `${systemPaths.join(':')}:${process.env.PATH || ''}`;

const execAsync = promisify(exec);
// Use this when any argument contains a remote name or a file name: arguments never go through a shell.
const execFileAsync = promisify(execFile);

function formatEtaHebrew(secs: number | null | undefined): string {
  if (secs == null || isNaN(secs) || secs < 0) return '--';
  const s = Math.round(secs);
  if (s === 0) return 'פחות מדקה';
  if (s < 60) return `${s} שניות`;
  const totalMins = Math.floor(s / 60);
  if (totalMins < 60) return `${totalMins} דקות`;
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (remMins === 0) return hours === 1 ? 'שעה אחת' : `${hours} שעות`;
  const hourText = hours === 1 ? 'שעה אחת' : `${hours} שעות`;
  return `${hourText} ו-${remMins} דקות`;
}

export class RcloneManager {
  private rclonePath: string = '/opt/homebrew/bin/rclone';
  private configPath: string = '';
  private activeProcesses: Map<string, any> = new Map();
  private isDetected: boolean = false;
  private versionInfo: string = '';
  private onLogCallback?: (entry: { level: 'info' | 'warn' | 'error' | 'command'; message: string }) => void;
  private onProgressCallback?: (task: Partial<TransferTask> & { id: string }) => void;
  private onOpenUrlCallback?: (url: string) => void;

  private userDataPath: string = '';
  /** one long-lived rclone process for quick requests (list, mkdir, delete, space...); falls back to the command line */
  private rcd = new RcdEngine(
    () => this.rclonePath,
    () => this.configPath,
    (l, m) => this.log(l, m),
    () => (this.userDataPath ? path.join(this.userDataPath, 'rcd.pid') : ''),
  );
  private rcdDisabledByEnv = process.env.RECLONE_NO_RCD === '1';

  constructor(userDataPath?: string) {
    if (userDataPath) {
      this.userDataPath = userDataPath;
    }
    this.configPath = path.join(os.homedir(), '.config/rclone/rclone.conf');
    this.detectRclonePath();
  }

  /** Start the background engine (after rclone was found). */
  public startEngine() { if (this.isDetected && !this.rcdDisabledByEnv) this.rcd.warmUp(); }
  public stopEngine() { this.rcd.stop(); }
  public setEngineEnabled(on: boolean) {
    this.rcd.setEnabled(on && !this.rcdDisabledByEnv);
    if (on) this.startEngine();
  }
  /** The set of accounts or their keys changed: restart the engine so it reads the new configuration. */
  private engineConfigChanged() { this.rcd.stop(); this.startEngine(); }

  /** Try the background engine first; use the plain command only when the engine itself is unavailable. */
  private async viaEngine<T>(method: string, params: unknown, fallback: () => Promise<T>, timeoutMs?: number): Promise<T> {
    if (!this.isDetected || this.rcdDisabledByEnv) return fallback();
    try {
      return await this.rcd.call<T>(method, params, timeoutMs);
    } catch (e) {
      if (e instanceof RcdUnavailable) return fallback();
      throw e;
    }
  }

  /** A local URL + header that reads `remote:filePath` through the engine, or null when the engine is off (then the file is copied instead). */
  public async streamTarget(remote: string, filePath: string): Promise<{ url: string; authorization: string } | null> {
    if (!this.isDetected || this.rcdDisabledByEnv) return null;
    try {
      const { base, authorization } = await this.rcd.serveEndpoint();
      const enc = (s: string) => s.split('/').filter(Boolean).map(encodeURIComponent).join('/');
      return { url: `${base}/[${encodeURIComponent(remote)}:]/${enc(filePath)}`, authorization };
    } catch {
      return null;
    }
  }

  public setCallbacks(
    onLog: (entry: { level: 'info' | 'warn' | 'error' | 'command'; message: string }) => void,
    onProgress: (task: Partial<TransferTask> & { id: string }) => void,
    onOpenUrl?: (url: string) => void
  ) {
    this.onLogCallback = onLog;
    this.onProgressCallback = onProgress;
    this.onOpenUrlCallback = onOpenUrl;
  }

  public log(level: 'info' | 'warn' | 'error' | 'command', message: string) {
    if (this.onLogCallback) {
      this.onLogCallback({ level, message });
    }
  }

  public setUserDataPath(p: string) {
    this.userDataPath = p;
  }

  public isLocalRemote(rem?: string): boolean {
    if (!rem) return true;
    const clean = rem.trim();
    return (
      clean === '' ||
      clean === 'local' ||
      clean === 'Local Mac' ||
      clean === 'Local PC' ||
      clean === 'Local Disk' ||
      clean === 'Local Storage' ||
      clean === 'Local' ||
      clean.startsWith('/') ||
      clean.startsWith('\\') ||
      /^[a-zA-Z]:[\\/]/.test(clean) ||
      /^[a-zA-Z]:$/.test(clean)
    );
  }

  public sanitizeLocalPath(rawPath: string): string {
    if (!rawPath) return os.homedir();
    let cleaned = rawPath.trim();
    // Strip surrounding quotes
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    // Remove URI protocol prefix if present
    if (cleaned.startsWith('file://')) {
      try {
        cleaned = fileURLToPath(cleaned);
      } catch {
        cleaned = cleaned.replace(/^file:\/\//i, '');
      }
    } else {
      cleaned = cleaned.replace(/^(?:mac|local\s*mac|local-resource):\/{0,3}/i, '/');
    }
    // Decode URI encoding if present (e.g. %20 for spaces)
    if (/%[0-9a-fA-F]{2}/.test(cleaned)) {
      try {
        cleaned = decodeURIComponent(cleaned);
      } catch {}
    }
    // Expand home directory tilde ~
    if (cleaned === '~') {
      cleaned = os.homedir();
    } else if (cleaned.startsWith('~/') || cleaned.startsWith('~\\')) {
      cleaned = path.join(os.homedir(), cleaned.slice(2));
    }
    // Windows drive normalization (e.g. /c/Users/... -> C:\Users\...)
    if (process.platform === 'win32') {
      const winDriveMatch = cleaned.match(/^\/([a-zA-Z]):?[\\/](.*)/);
      if (winDriveMatch) {
        cleaned = `${winDriveMatch[1].toUpperCase()}:\\${winDriveMatch[2].replace(/\//g, '\\')}`;
      }
    }
    // Normalize path separators
    cleaned = path.normalize(cleaned);
    // Ensure absolute path
    if (!path.isAbsolute(cleaned)) {
      cleaned = path.resolve(os.homedir(), cleaned);
    }
    return cleaned;
  }

  public cleanCloudPath(cloudPath: string): string {
    if (!cloudPath) return '';
    return cloudPath
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\/+/g, '/')
      .replace(/\/$/, '')
      .trim();
  }

  public formatPermissionError(targetPath: string, err: any): string {
    const isDarwin = process.platform === 'darwin';
    const isWin = process.platform === 'win32';
    const code = err?.code || '';
    const errStr = String(err).toLowerCase();
    if (
      code === 'EACCES' ||
      code === 'EPERM' ||
      errStr.includes('permission denied') ||
      errStr.includes('operation not permitted') ||
      errStr.includes('access is denied')
    ) {
      if (isDarwin) {
        return `שגיאת הרשאות macOS: אין גישה לקובץ או לתיקייה "${path.basename(targetPath)}". יש לאפשר הרשאת "גישה מלאה לדיסק" (Full Disk Access) או "קבצים ותיקיות" עבור Reclone Pro בהגדרות המערכת (System Settings > Privacy & Security).`;
      } else if (isWin) {
        return `שגיאת הרשאות גישה ב-Windows: אין גישה לקובץ/תיקייה "${path.basename(targetPath)}". ייתכן שנדרשות הרשאות מנהל מערכת (Administrator).`;
      }
      return `שגיאת הרשאות מערכת (Permission Denied): אין הרשאה לקרוא או לכתוב בנתיב: ${targetPath}`;
    }
    return `שגיאה בגישה לנתיב "${path.basename(targetPath)}": ${err?.message || err}`;
  }

  public formatRcloneError(rawError: string, task: TransferTask): string {
    const err = (rawError || '').trim();
    if (!err) {
      return `העברת "${task.name}" נכשלה (שגיאה לא מוגדרת)`;
    }
    const lower = err.toLowerCase();
    if (
      lower.includes('permission denied') ||
      lower.includes('operation not permitted') ||
      lower.includes('access is denied')
    ) {
      if (process.platform === 'darwin') {
        return `שגיאת הרשאות macOS: נדחתה הגישה עבור "${task.name}". יש לאפשר הרשאת Full Disk Access בהגדרות הפרטיות והאבטחה של macOS.`;
      }
      return `שגיאת הרשאות מערכת: נדחתה הגישה לקובץ או לתיקייה "${task.name}".`;
    }
    if (
      lower.includes('directory not found') ||
      lower.includes('no such file or directory') ||
      lower.includes('cannot find the path')
    ) {
      return `הקובץ או התיקייה המקוריים אינם קיימים או שהועברו (${task.name})`;
    }
    if (
      lower.includes('quotaexceeded') ||
      lower.includes('quota exceeded') ||
      lower.includes('storage full')
    ) {
      return `נפח האחסון בענן מלא או שחרגת ממכסת ההעלאה של החשבון (${task.dstRemote})`;
    }
    if (
      lower.includes('ratelimit') ||
      lower.includes('rate limit') ||
      lower.includes('user rate limit')
    ) {
      return `חרגת ממגבלת בקשות ההעלאה של ספק הענן (${task.dstRemote}). נסה שוב בעוד מספר דקות.`;
    }
    if (
      lower.includes('invalid_grant') ||
      lower.includes('token expired') ||
      lower.includes('authentication failed')
    ) {
      return `פג תוקף החיבור לחשבון הענן (${task.dstRemote}). יש להתחבר מחדש במסך ניהול חשבונות.`;
    }
    const cleaned = err
      .replace(/^ERROR\s*:\s*/i, '')
      .replace(/^Failed to (?:copy|copyto|move|moveto|sync):\s*/i, '')
      .replace(/^[0-9T:.\-+Z]+ [a-z0-9/.]+:\s*/i, '');
    return `העברת "${task.name}" נכשלה: ${cleaned}`;
  }

  public async detectRclonePath(customPath?: string, autoSetupIfMissing: boolean = false): Promise<{ detected: boolean; path: string; version: string; configPath: string }> {
    const isWin = process.platform === 'win32';
    const localUserExe = this.userDataPath
      ? path.join(this.userDataPath, 'bin', isWin ? 'rclone.exe' : 'rclone')
      : '';

    const candidatePaths = [
      customPath,
      localUserExe,
      isWin ? 'C:\\Program Files\\rclone\\rclone.exe' : '',
      isWin ? path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'rclone', 'rclone.exe') : '',
      isWin ? 'rclone.exe' : '',
      '/opt/homebrew/bin/rclone',
      '/usr/local/bin/rclone',
      '/usr/bin/rclone',
      path.join(os.homedir(), '.local/bin/rclone'),
      this.rclonePath,
      'rclone',
    ].filter(Boolean) as string[];

    for (const testPath of candidatePaths) {
      try {
        if ((testPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(testPath)) && !fs.existsSync(testPath)) {
          continue;
        }

        const { stdout } = await execAsync(`"${testPath}" version`, {
          env: process.env,
        });
        const firstLine = stdout.split('\n')[0] || '';
        if (this.rclonePath !== testPath) this.rcd.stop(); // different binary: the old engine must not keep running
        this.rclonePath = testPath;
        this.isDetected = true;
        this.versionInfo = firstLine.trim();

        // Detect config path via rclone config file
        try {
          const { stdout: cfgOut } = await execAsync(`"${testPath}" config file`, { env: process.env });
          const match = cfgOut.match(/(?:stored at:|file:)\s*(.+)/i);
          if (match && match[1]) {
            this.configPath = match[1].trim();
          }
        } catch {}

        this.log('info', `זוהה Rclone תקין במערכת: "${testPath}" (${this.versionInfo})`);
        return { detected: true, path: testPath, version: this.versionInfo, configPath: this.configPath };
      } catch {}
    }

    this.isDetected = false;
    this.versionInfo = isWin ? 'לא מותקן (נדרשת הורדה והגדרה או נתיב ידני)' : 'לא מותקן (נדרשת התקנה דרך Homebrew או הגדרת נתיב)';
    this.log('warn', 'קובץ ההרצה של Rclone לא נמצא במערכת.');

    // Auto-setup on Windows if missing
    if (isWin && autoSetupIfMissing && this.userDataPath) {
      this.log('info', 'מפעיל הורדה והגדרה אוטומטית של Rclone עבור Windows...');
      const setupRes = await this.installForWindows();
      if (setupRes.success && setupRes.path) {
        return await this.detectRclonePath(setupRes.path, false);
      }
    }

    return { detected: false, path: this.rclonePath, version: this.versionInfo, configPath: this.configPath };
  }

  public getSettings() {
    return {
      rclonePath: this.rclonePath,
      rcloneDetected: this.isDetected,
      rcloneVersion: this.versionInfo,
      rcloneConfigPath: this.configPath,
    };
  }

  public getRcloneInfo() {
    return this.getSettings();
  }

  public getRclonePath(): string {
    return this.rclonePath;
  }

  public async installViaHomebrew(): Promise<{ success: boolean; message: string }> {
    const brewCmd = fs.existsSync('/opt/homebrew/bin/brew')
      ? '/opt/homebrew/bin/brew'
      : fs.existsSync('/usr/local/bin/brew')
      ? '/usr/local/bin/brew'
      : 'brew';

    this.log('command', `הפעלת התקנה דרך Homebrew: ${brewCmd} install rclone`);
    try {
      const { stdout, stderr } = await execAsync(`"${brewCmd}" install rclone`, {
        env: process.env,
      });
      this.log('info', `פלט התקנת Homebrew: ${stdout || stderr}`);
      await this.detectRclonePath('/opt/homebrew/bin/rclone');
      return { success: true, message: 'ההתקנה הושלמה בהצלחה' };
    } catch (err: any) {
      this.log('error', `שגיאה בהתקנת Homebrew: ${err?.message || err}`);
      return { success: false, message: err?.message || 'ההתקנה נכשלה' };
    }
  }

  /** Small https GET with redirects. `onData` reports progress for big downloads. */
  public httpsGet(url: string, dest?: string, onProgress?: (done: number, total: number) => void, hops = 0): Promise<string> {
    return new Promise((resolve, reject) => {
      if (hops > 5) { reject(new Error('Too many redirects')); return; }
      if (!url.startsWith('https://')) { reject(new Error('Only https downloads are allowed')); return; }
      https.get(url, { headers: { 'User-Agent': 'reclone-pro' } }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          this.httpsGet(new URL(res.headers.location, url).toString(), dest, onProgress, hops + 1).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
        if (!dest) {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          res.on('error', reject);
          return;
        }
        const total = Number(res.headers['content-length']) || 0;
        let done = 0;
        const out = fs.createWriteStream(dest);
        res.on('data', (c) => { done += c.length; onProgress?.(done, total); });
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve(dest)));
        out.on('error', reject);
        res.on('error', reject);
      }).on('error', reject);
    });
  }

  /**
   * Download the official Rclone for this computer (macOS, Windows or Linux) into the app's own folder.
   * The zip is checked against the SHA256 list published by rclone before anything is unpacked.
   */
  public async installRclone(onProgress?: (p: { stage: 'version' | 'download' | 'verify' | 'unpack' | 'done'; percent: number }) => void): Promise<{ success: boolean; message: string; path?: string }> {
    if (!this.userDataPath) return { success: false, message: 'userDataPath is not set' };
    const isWin = process.platform === 'win32';
    const osName = isWin ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
    const arch = os.arch() === 'arm64' ? 'arm64' : os.arch() === 'ia32' ? '386' : os.arch() === 'arm' ? 'arm-v7' : 'amd64';
    const binDir = path.join(this.userDataPath, 'bin');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reclone-rclone-'));
    const zip = path.join(work, 'rclone.zip');
    try {
      onProgress?.({ stage: 'version', percent: 0 });
      const ver = (await this.httpsGet('https://downloads.rclone.org/version.txt')).trim().split(/\s+/)[1];
      if (!/^v\d+\.\d+\.\d+$/.test(ver || '')) throw new Error('Could not read the current Rclone version');
      const file = `rclone-${ver}-${osName}-${arch}.zip`;
      const base = `https://downloads.rclone.org/${ver}`;
      this.log('command', `Downloading Rclone ${ver}: ${base}/${file}`);

      await this.httpsGet(`${base}/${file}`, zip, (d, t) => onProgress?.({ stage: 'download', percent: t ? Math.round((d / t) * 100) : 0 }));

      onProgress?.({ stage: 'verify', percent: 100 });
      const sums = await this.httpsGet(`${base}/SHA256SUMS`);
      const line = sums.split('\n').find((l) => l.trim().endsWith(` ${file}`));
      const expected = line?.trim().split(/\s+/)[0]?.toLowerCase();
      if (!expected || !/^[0-9a-f]{64}$/.test(expected)) throw new Error('No checksum was published for the download');
      const { createHash } = await import('crypto');
      const actual = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
      if (actual !== expected) throw new Error('The downloaded file does not match its checksum, so it was discarded');

      onProgress?.({ stage: 'unpack', percent: 100 });
      const extractDir = path.join(work, 'x');
      fs.mkdirSync(extractDir, { recursive: true });
      await extractZip(zip, { dir: path.resolve(extractDir) });
      const exeName = isWin ? 'rclone.exe' : 'rclone';
      let found = '';
      const walk = (dir: string) => {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (fs.statSync(full).isDirectory()) walk(full);
          else if (f === exeName) found = full;
        }
      };
      walk(extractDir);
      if (!found) throw new Error(`${exeName} was not found inside the download`);

      fs.mkdirSync(binDir, { recursive: true });
      const target = path.join(binDir, exeName);
      try { fs.unlinkSync(target); } catch { /* not there yet */ }
      fs.copyFileSync(found, target);
      if (!isWin) fs.chmodSync(target, 0o755);

      const det = await this.detectRclonePath(target);
      onProgress?.({ stage: 'done', percent: 100 });
      return det.detected
        ? { success: true, message: det.version, path: target }
        : { success: false, message: 'Rclone was unpacked but could not be started', path: target };
    } catch (err: any) {
      this.log('error', `Rclone download failed: ${err?.message || err}`);
      return { success: false, message: err?.message || 'Download failed' };
    } finally {
      try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  public async installForWindows(): Promise<{ success: boolean; message: string; path?: string }> {
    return this.installRclone();
  }

  public async listRemotes(): Promise<RemoteInfo[]> {
    const remotes: RemoteInfo[] = [
      {
        name: 'Local Mac',
        type: 'local',
        icon: 'laptop',
        isLocal: true,
      },
    ];

    if (this.isDetected) {
      try {
        const { stdout } = await execAsync(`"${this.rclonePath}" listremotes --long`, { env: process.env });
        const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          const parts = line.split(/\s+/);
          const remoteName = (parts[0] || '').replace(/:$/, '');
          const remoteType = parts[1] || 'cloud';
          if (remoteName) {
            remotes.push({
              name: remoteName,
              type: remoteType,
              icon: remoteType === 'union' ? 'layers' : 'cloud',
              isLocal: false,
              isUnion: remoteType === 'union',
            });
          }
        }
      } catch {
        try {
          const { stdout } = await execAsync(`"${this.rclonePath}" listremotes`, { env: process.env });
          const lines = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
          for (const line of lines) {
            const remoteName = line.replace(/:$/, '');
            remotes.push({
              name: remoteName,
              type: 'cloud',
              icon: 'cloud',
              isLocal: false,
            });
          }
        } catch (err: any) {
          this.log('error', `שגיאה בקריאת remotes מ-Rclone: ${err?.message || err}`);
        }
      }
    }

    // Direct fallback from rclone.conf
    if (remotes.length === 1 && fs.existsSync(this.configPath)) {
      try {
        const content = await fs.promises.readFile(this.configPath, 'utf-8');
        const lines = content.split('\n');
        let currentSection = '';
        let currentType = 'cloud';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          const sectionMatch = line.match(/^\[(.*)\]$/);
          if (sectionMatch) {
            if (currentSection && !remotes.some((r) => r.name === currentSection)) {
              remotes.push({
                name: currentSection,
                type: currentType,
                icon: currentType === 'union' ? 'layers' : 'cloud',
                isLocal: false,
                isUnion: currentType === 'union',
              });
            }
            currentSection = sectionMatch[1];
            currentType = 'cloud';
          } else if (line.startsWith('type =') || line.startsWith('type=')) {
            currentType = line.split('=')[1].trim();
          }
        }
        if (currentSection && !remotes.some((r) => r.name === currentSection)) {
          remotes.push({
            name: currentSection,
            type: currentType,
            icon: currentType === 'union' ? 'layers' : 'cloud',
            isLocal: false,
            isUnion: currentType === 'union',
          });
        }
      } catch (e: any) {
        this.log('error', `שגיאה בפענוח rclone.conf: ${e.message}`);
      }
    }

    return remotes;
  }

  public async getStorageUsage(remote: string): Promise<RemoteStorageInfo> {
    if (remote === 'Local Mac' || remote === 'local' || remote === '') {
      try {
        const stat = await fs.promises.statfs(os.homedir());
        const bsize = stat.bsize || 4096;
        const total = stat.blocks * bsize;
        const free = stat.bavail * bsize;
        const used = total - free;
        return { total, used, free };
      } catch {
        return { total: 0, used: 0, free: 0 };
      }
    }

    if (this.isDetected) {
      try {
        const json = await this.viaEngine<any>('operations/about', { fs: `${remote}:` }, async () => {
          const { stdout } = await execFileAsync(this.rclonePath, ['about', `${remote}:`, '--json'], { env: process.env, timeout: 45000 });
          return JSON.parse(stdout);
        }, 45000);
        return {
          total: json.total || 0,
          used: json.used || 0,
          free: json.free || 0,
          trashed: json.trashed || 0,
        };
      } catch (err: any) {
        this.log('warn', `לא ניתן לחשב נפח עבור ${remote}: ${err.message}`);
      }
    }

    return { total: 0, used: 0, free: 0 };
  }

  /** Public "anyone with the link" URL of a cloud item. Throws with rclone's message when sharing is not allowed. */
  public async publicLink(remote: string, filePath: string): Promise<string> {
    const clean = this.cleanCloudPath(filePath);
    const res = await this.viaEngine<{ url?: string }>('operations/publiclink', { fs: `${remote}:`, remote: clean }, async () => {
      const { stdout } = await execFileAsync(this.rclonePath, ['link', `${remote}:${clean}`], { env: process.env, timeout: 30000 });
      const url = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\/\S+$/i.test(l));
      return { url };
    }, 30000);
    if (!res.url || !/^https?:\/\//i.test(res.url)) throw new Error('Could not create a public link.');
    return res.url;
  }

  public async getPathSize(remote: string, dirPath: string = ''): Promise<{ count: number; bytes: number }> {
    const cleanPath = (dirPath || '').replace(/^\/+/, '');
    const isLocal = !remote || remote === 'Local Mac' || remote === 'local' || remote.startsWith('/');

    if (isLocal) {
      const rootDir = remote && remote.startsWith('/')
        ? path.join(remote, cleanPath)
        : (cleanPath.startsWith('/') ? cleanPath : path.join(os.homedir(), cleanPath));

      let totalFiles = 0;
      let totalSize = 0;
      const walk = (d: string) => {
        try {
          const entries = fs.readdirSync(d, { withFileTypes: true });
          for (const ent of entries) {
            const p = path.join(d, ent.name);
            if (ent.isDirectory()) {
              walk(p);
            } else if (ent.isFile()) {
              totalFiles++;
              try { totalSize += fs.statSync(p).size; } catch {}
            }
          }
        } catch {}
      };

      if (fs.existsSync(rootDir)) {
        if (fs.statSync(rootDir).isDirectory()) {
          walk(rootDir);
        } else {
          return { count: 1, bytes: fs.statSync(rootDir).size };
        }
      }
      return { count: totalFiles, bytes: totalSize };
    }

    // Remote Rclone path
    const remoteTarget = cleanPath ? `${remote}:${cleanPath}` : `${remote}:`;
    try {
      const data = await this.viaEngine<any>('operations/size', { fs: remoteTarget }, async () => {
        const { stdout } = await execFileAsync(this.rclonePath, ['size', remoteTarget, '--json'], { env: process.env, timeout: 30000 });
        return JSON.parse(stdout);
      }, 120000);
      return {
        count: Number(data.count || 0),
        bytes: Number(data.bytes || 0),
      };
    } catch {
      try {
        const { stdout } = await execFileAsync(this.rclonePath, ['size', remoteTarget], {
          env: process.env,
          timeout: 30000,
        });
        const countMatch = stdout.match(/Total objects:\s*(\d+)/i);
        const bytesMatch = stdout.match(/Total size:.*?\((\d+)\s*Byte/i);
        const count = countMatch ? parseInt(countMatch[1], 10) : 0;
        const bytes = bytesMatch ? parseInt(bytesMatch[1], 10) : 0;
        return { count, bytes };
      } catch {
        return { count: 0, bytes: 0 };
      }
    }
  }

  // ---- folder sync: look first (dry run), then run --------------------------------------------
  private syncPreviews = new Map<string, ReturnType<typeof spawn>>();

  /** rclone's name for a folder: an absolute path on this computer, or "remote:path" in the cloud */
  public syncEndpoint(remote: string, dirPath: string): string {
    if (this.isLocalRemote(remote)) return this.sanitizeLocalPath(dirPath || os.homedir());
    const clean = this.cleanCloudPath(dirPath).replace(/^\/+|\/+$/g, '');
    return clean ? `${remote}:${clean}` : `${remote}:`;
  }

  /**
   * Why a sync between these two folders must not run (or '' when it is fine).
   * Same folder, one inside the other, or mirroring onto the root of a drive / the home folder are refused.
   */
  public syncProblem(srcRemote: string, srcPath: string, dstRemote: string, dstPath: string, mode: SyncMode): string {
    const a = this.syncEndpoint(srcRemote, srcPath).replace(/\\/g, '/').replace(/\/+$/, '');
    const b = this.syncEndpoint(dstRemote, dstPath).replace(/\\/g, '/').replace(/\/+$/, '');
    if (a === b) return 'same';
    if (a.startsWith(`${b}/`) || b.startsWith(`${a}/`) || (b.endsWith(':') && a.startsWith(b)) || (a.endsWith(':') && b.startsWith(a))) return 'nested';
    if (mode === 'mirror') {
      const home = os.homedir().replace(/\\/g, '/').replace(/\/+$/, '');
      if (b.endsWith(':') || b === '' || b === home || /^[a-zA-Z]:$/.test(b) || path.parse(this.syncEndpoint(dstRemote, dstPath)).root === this.syncEndpoint(dstRemote, dstPath)) return 'root';
    }
    return '';
  }

  /**
   * Dry run: what a sync would copy, update and delete. Nothing is changed.
   * `--combined -` prints one line per file ("+ new", "* changed", "- only in target", "= same"),
   * and the JSON log on stderr gives the sizes.
   */
  /** rclone filter flags for a rule: name patterns and a minimum age */
  public filterArgs(f?: SyncFilters): string[] {
    const out: string[] = [];
    for (const pat of f?.include ?? []) { const v = pat.trim(); if (v) out.push('--include', v); }
    if (f?.minAgeDays && f.minAgeDays > 0) out.push('--min-age', `${Math.floor(f.minAgeDays)}d`);
    return out;
  }

  public previewSync(id: string, srcRemote: string, srcPath: string, dstRemote: string, dstPath: string, mode: SyncMode, checksum: boolean, filters?: SyncFilters): Promise<SyncPreview> {
    const LIMIT = 2000;
    const empty = (): SyncPreview => ({ copy: [], update: [], del: [], delDirs: [], counts: { copy: 0, update: 0, del: 0, same: 0 }, bytes: { copy: 0, update: 0, del: 0 }, truncated: false });
    const problem = this.syncProblem(srcRemote, srcPath, dstRemote, dstPath, mode);
    if (problem) return Promise.resolve({ ...empty(), error: `blocked:${problem}` });
    if (!this.isDetected) return Promise.resolve({ ...empty(), error: 'Rclone is not available' });
    const src = this.syncEndpoint(srcRemote, srcPath);
    const dst = this.syncEndpoint(dstRemote, dstPath);
    const args = [mode === 'mirror' ? 'sync' : mode === 'move' ? 'move' : 'copy', src, dst, '--dry-run', '--combined', '-', '--use-json-log', '--fast-list', '--checkers=16', ...this.filterArgs(filters)];
    if (checksum) args.push('--checksum');
    this.log('command', `${this.rclonePath} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);
    return new Promise((resolve) => {
      const res = empty();
      const sizes = new Map<string, number>();
      const proc = spawn(this.rclonePath, args, { env: process.env });
      this.syncPreviews.set(id, proc);
      let cancelled = false;
      (proc as any).__cancel = () => { cancelled = true; };
      let out = ''; let err = ''; let errTail = '';
      const take = (line: string) => {
        if (line.length < 3 || line[1] !== ' ') return;
        const mark = line[0]; const p = line.slice(2);
        const list = mark === '+' ? 'copy' : mark === '*' ? 'update' : mark === '-' && mode === 'mirror' ? 'del' : mark === '=' ? 'same' : '';
        if (!list) return;
        res.counts[list as keyof SyncPreview['counts']] += 1;
        if (list === 'same') return;
        const arr = res[list as 'copy' | 'update' | 'del'];
        if (arr.length < LIMIT) arr.push({ path: p, size: -1 }); else res.truncated = true;
      };
      const readLog = (line: string) => {
        if (!line.startsWith('{')) { if (line.trim()) errTail = line.trim(); return; }
        try {
          const j = JSON.parse(line);
          if (j.skipped === 'remove directory' && mode === 'mirror' && typeof j.object === 'string') { if (res.delDirs.length < LIMIT) res.delDirs.push(j.object); return; }
          if ((j.skipped === 'copy' || j.skipped === 'delete') && typeof j.object === 'string' && typeof j.size === 'number') { sizes.set(`${j.skipped}|${j.object}`, j.size); return; }
          if (j.level === 'error' && j.msg) errTail = String(j.msg);
        } catch { /* not JSON */ }
      };
      proc.stdout.on('data', (d) => { out += d.toString('utf8'); const ls = out.split('\n'); out = ls.pop() || ''; ls.forEach(take); });
      proc.stderr.on('data', (d) => { err += d.toString('utf8'); const ls = err.split('\n'); err = ls.pop() || ''; ls.forEach(readLog); });
      proc.on('error', (e) => { this.syncPreviews.delete(id); resolve({ ...res, error: e.message }); });
      proc.on('close', (code) => {
        this.syncPreviews.delete(id);
        if (out) take(out); if (err) readLog(err);
        for (const [list, kind] of [['copy', 'copy'], ['update', 'copy'], ['del', 'delete']] as const) {
          for (const e of res[list]) { const n = sizes.get(`${kind}|${e.path}`); if (n !== undefined) { e.size = n; } }
        }
        sizes.forEach((n, key) => {
          const [kind, p] = [key.slice(0, key.indexOf('|')), key.slice(key.indexOf('|') + 1)];
          if (kind === 'delete') res.bytes.del += n;
          else if (res.update.some((e) => e.path === p)) res.bytes.update += n;
          else res.bytes.copy += n;
        });
        if (cancelled) { resolve({ ...res, error: 'cancelled' }); return; }
        if (code !== 0) { resolve({ ...res, error: errTail || `rclone exit ${code}` }); return; }
        resolve(res);
      });
    });
  }

  public cancelSyncPreview(id: string) {
    const p = this.syncPreviews.get(id);
    if (!p) return;
    (p as any).__cancel?.();
    try { p.kill(); } catch { /* gone */ }
  }

  private searches = new Map<string, () => void>();

  /**
   * Search a whole account (or folder) by name. Results stream in batches while rclone walks the tree,
   * so the first hits show up right away even on a huge drive. `cancelSearch(id)` stops it.
   */
  public searchFiles(id: string, remote: string, dirPath: string, term: string,
    onBatch: (items: RcloneItem[]) => void, onDone: (info: { error?: string; cancelled?: boolean }) => void): void {
    const needle = term.trim();
    if (!needle) { onDone({}); return; }
    let stopped = false;
    const finish = (info: { error?: string }) => { if (this.searches.delete(id)) onDone(stopped ? { cancelled: true } : info); };

    if (this.isLocalRemote(remote)) {
      const root = this.sanitizeLocalPath(dirPath || os.homedir());
      const low = needle.toLowerCase();
      this.searches.set(id, () => { stopped = true; });
      (async () => {
        let batch: RcloneItem[] = [];
        const flush = () => { if (batch.length) { onBatch(batch); batch = []; } };
        const stack = [root];
        while (stack.length && !stopped) {
          const dir = stack.pop()!;
          let entries: fs.Dirent[] = [];
          try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
          for (const e of entries) {
            if (stopped) break;
            if (e.name.startsWith('.')) continue;
            const full = path.join(dir, e.name);
            const isDir = e.isDirectory();
            if (isDir) stack.push(full);
            else if (!e.isFile()) continue;
            if (!e.name.toLowerCase().includes(low)) continue;
            let size = 0; let mtime = new Date();
            try { const st = await fs.promises.stat(full); size = isDir ? 0 : st.size; mtime = st.mtime; } catch { /* still list it */ }
            batch.push({ Path: full, Name: e.name, Size: size, ModTime: mtime.toISOString(), IsDir: isDir });
            if (batch.length >= 25) flush();
          }
        }
        flush();
      })().then(() => finish({}), (err) => finish({ error: String(err?.message || err) }));
      return;
    }

    if (!this.isDetected) { this.searches.set(id, () => {}); finish({ error: 'Rclone is not available' }); return; }
    const cleanCloud = this.cleanCloudPath(dirPath);
    const target = cleanCloud ? `${remote}:${cleanCloud}` : `${remote}:`;
    const glob = needle.replace(/[\\*?\[\]{}]/g, '\\$&');
    const args = ['lsf', target, '-R', '--format', 'pst', '--separator', '\t', '--ignore-case', '--include', `*${glob}*`];
    this.log('command', `${this.rclonePath} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);
    const proc = spawn(this.rclonePath, args, { env: process.env });
    this.searches.set(id, () => { stopped = true; try { proc.kill(); } catch { /* gone */ } });
    const base = cleanCloud ? cleanCloud.replace(/^\/+|\/+$/g, '') : '';
    let buf = ''; let err = '';
    const toItems = (lines: string[]) => {
      const out: RcloneItem[] = [];
      for (const line of lines) {
        const parts = line.split('\t');
        if (parts.length < 3) continue;
        let rel = parts[0].replace(/\\/g, '/');
        const isDir = rel.endsWith('/');
        if (isDir) rel = rel.slice(0, -1);
        // rclone also lists folders that only lead to a match: keep real name matches only
        if (!(rel.split('/').pop() || rel).toLowerCase().includes(needle.toLowerCase())) continue;
        const size = Number(parts[1]); const when = new Date(parts.slice(2).join('\t').replace(' ', 'T'));
        out.push({
          Path: base ? `${base}/${rel}` : rel, Name: rel.split('/').pop() || rel, IsDir: isDir,
          Size: isDir || isNaN(size) ? 0 : size, ModTime: isNaN(when.getTime()) ? new Date().toISOString() : when.toISOString(),
        });
      }
      return out;
    };
    let pending: string[] = []; let timer: NodeJS.Timeout | null = null;
    const flush = () => { timer = null; if (pending.length) { const l = pending; pending = []; onBatch(toItems(l)); } };
    proc.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      const lines = buf.split('\n'); buf = lines.pop() || '';
      for (const l of lines) if (l) pending.push(l);
      if (pending.length >= 25) flush(); else if (!timer) timer = setTimeout(flush, 150);
    });
    proc.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-2000); });
    proc.on('error', (e) => finish({ error: String(e.message) }));
    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (buf) pending.push(buf);
      flush();
      finish(code === 0 || stopped ? {} : { error: err.trim().split('\n').pop() || `rclone exit ${code}` });
    });
  }

  public cancelSearch(id: string) { this.searches.get(id)?.(); }

  public async listItems(remote: string, dirPath: string = '', showHidden: boolean = false): Promise<RcloneItem[]> {
    if (this.isLocalRemote(remote)) {
      return this.listLocalItems(dirPath || os.homedir(), showHidden);
    }

    if (this.isDetected) {
      try {
        const cleanCloud = this.cleanCloudPath(dirPath);
        const fullRemotePath = cleanCloud ? `${remote}:${cleanCloud}` : `${remote}:`;
        this.log('command', `${this.rclonePath} lsjson "${fullRemotePath}" --max-depth 1`);
        // No --fast-list: with --max-depth 1 it still walks the whole drive (40s instead of 5s on a big Google Drive).
        const listed = await this.viaEngine<{ list: RcloneItem[] }>(
          'operations/list',
          { fs: `${remote}:`, remote: cleanCloud, opt: { recurse: false } },
          async () => {
            const { stdout } = await execFileAsync(this.rclonePath, ['lsjson', fullRemotePath, '--max-depth', '1'], {
              env: process.env,
              maxBuffer: 25 * 1024 * 1024,
            });
            return { list: JSON.parse(stdout) as RcloneItem[] };
          },
          120000,
        );
        let items = (listed.list || []) as RcloneItem[];
        if (!showHidden) {
          items = items.filter((i) => !i.Name.startsWith('.'));
        }
        // Normalize item.Path to be full relative path from remote root so subfolders/files retain full path
        const cleanDir = cleanCloud ? cleanCloud.replace(/^\/+|\/+$/g, '') : '';
        items = items.map((i) => {
          const rel = (i.Path || i.Name || '').replace(/\\/g, '/').replace(/^\/+/, '');
          return {
            ...i,
            Path: cleanDir ? `${cleanDir}/${rel}` : rel,
          };
        });
        return items;
      } catch (err: any) {
        this.log('error', `שגיאה בטעינת קבצים מ-${remote}: ${err?.message || err}`);
        throw err;
      }
    }

    throw new Error(`Rclone אינו זמין עבור פריטי ענן (${remote}).`);
  }

  private async listLocalItems(dirPath: string, showHidden: boolean): Promise<RcloneItem[]> {
    const targetDir = this.sanitizeLocalPath(dirPath || os.homedir());
    let entries: fs.Dirent[] = [];
    try {
      entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
    } catch (err: any) {
      const permMsg = this.formatPermissionError(targetDir, err);
      this.log('error', permMsg);
      throw new Error(permMsg);
    }

    const visible = entries.filter((e) => (showHidden || !e.name.startsWith('.')) && e.name !== '.DS_Store');
    const items: RcloneItem[] = new Array(visible.length);

    // stat many entries at once (in batches) instead of one after another: big folders list several times faster
    const BATCH = 64;
    for (let start = 0; start < visible.length; start += BATCH) {
      await Promise.all(visible.slice(start, start + BATCH).map(async (entry, offset) => {
        const fullPath = path.join(targetDir, entry.name);
        try {
          const stats = await fs.promises.stat(fullPath);
          items[start + offset] = {
            Path: fullPath,
            Name: entry.name,
            Size: stats.isDirectory() ? 0 : stats.size,
            ModTime: stats.mtime.toISOString(),
            IsDir: stats.isDirectory(),
            MimeType: stats.isDirectory() ? 'inode/directory' : this.guessMimeType(entry.name),
          };
        } catch {
          // broken link or no permission: still list it
          items[start + offset] = {
            Path: fullPath,
            Name: entry.name,
            Size: 0,
            ModTime: new Date().toISOString(),
            IsDir: entry.isDirectory(),
          };
        }
      }));
    }

    return items;
  }

  public async createDirectory(remote: string, dirPath: string, folderName: string): Promise<boolean> {
    if (this.isLocalRemote(remote)) {
      const baseDir = this.sanitizeLocalPath(dirPath || os.homedir());
      const fullPath = path.join(baseDir, folderName);
      try {
        await fs.promises.mkdir(fullPath, { recursive: true });
        this.log('info', `נוצרה תיקייה מקומית: ${fullPath}`);
        return true;
      } catch (err: any) {
        const permMsg = this.formatPermissionError(fullPath, err);
        this.log('error', permMsg);
        throw new Error(permMsg);
      }
    }

    if (this.isDetected) {
      const cleanDir = this.cleanCloudPath(dirPath);
      const targetPath = cleanDir ? `${cleanDir}/${folderName}` : folderName;
      await this.viaEngine('operations/mkdir', { fs: `${remote}:`, remote: targetPath }, async () => {
        await execFileAsync(this.rclonePath, ['mkdir', `${remote}:${targetPath}`], { env: process.env });
        return {};
      }, 120000);
      this.log('info', `נוצרה תיקייה בענן: ${remote}:${targetPath}`);
      return true;
    }

    throw new Error('Rclone CLI אינו זמין');
  }

  public async deleteItem(remote: string, itemPath: string, isDir: boolean): Promise<boolean> {
    if (this.isLocalRemote(remote)) {
      const fullPath = this.sanitizeLocalPath(itemPath);
      try {
        await fs.promises.rm(fullPath, { recursive: true, force: true });
        this.log('info', `נמחק פריט מקומי: ${fullPath}`);
        return true;
      } catch (err: any) {
        const permMsg = this.formatPermissionError(fullPath, err);
        this.log('error', permMsg);
        throw new Error(permMsg);
      }
    }

    if (this.isDetected) {
      const cleanPath = this.cleanCloudPath(itemPath);
      const cmd = isDir ? 'purge' : 'deletefile';
      await this.viaEngine(isDir ? 'operations/purge' : 'operations/deletefile', { fs: `${remote}:`, remote: cleanPath }, async () => {
        await execFileAsync(this.rclonePath, [cmd, `${remote}:${cleanPath}`], { env: process.env });
        return {};
      }, 300000);
      this.log('info', `נמחק פריט ענן: ${remote}:${cleanPath}`);
      return true;
    }

    throw new Error('Rclone CLI אינו זמין');
  }

  public async renameItem(remote: string, oldPath: string, newPath: string): Promise<boolean> {
    if (this.isLocalRemote(remote)) {
      const fullOld = this.sanitizeLocalPath(oldPath);
      const fullNew = this.sanitizeLocalPath(newPath);
      try {
        await fs.promises.rename(fullOld, fullNew);
        this.log('info', `שם פריט מקומי שונה ל-${fullNew}`);
        return true;
      } catch (err: any) {
        const permMsg = this.formatPermissionError(fullNew, err);
        this.log('error', permMsg);
        throw new Error(permMsg);
      }
    }

    if (this.isDetected) {
      const cleanOld = this.cleanCloudPath(oldPath);
      const cleanNew = this.cleanCloudPath(newPath);
      await execFileAsync(this.rclonePath, ['moveto', `${remote}:${cleanOld}`, `${remote}:${cleanNew}`], { env: process.env });
      this.log('info', `שם פריט ענן שונה: ${cleanNew}`);
      return true;
    }

    throw new Error('Rclone CLI אינו זמין');
  }

  public async createRemote(name: string, type: string, params: Record<string, string>): Promise<boolean> {
    this.log('command', `יצירת חשבון חדש: [${name}] סוג: ${type}`);

    if (this.isDetected) {
      // Build rclone config create command
      const args = ['config', 'create', name, type];

      if (type === 'drive' || type === 'onedrive' || type === 'dropbox') {
        args.push('config_is_local', 'true');
      }

      for (const [k, v] of Object.entries(params)) {
        if (v && v.trim()) {
          args.push(`${k}=${v.trim()}`);
        }
      }

      this.log('command', `${this.rclonePath} ${args.join(' ')}`);

      return new Promise<boolean>((resolve, reject) => {
        const proc = spawn(this.rclonePath, args, { env: process.env });
        let urlOpened = false;

        const checkOutput = (data: Buffer) => {
          const text = data.toString();
          this.log('info', `[Rclone Auth] ${text.trim()}`);

          // Look for OAuth URLs
          const match = text.match(/(https:\/\/(?:accounts\.google\.com|login\.microsoftonline\.com|www\.dropbox\.com)[^\s]+|http:\/\/127\.0\.0\.1:\d+[^\s]+|http:\/\/localhost:\d+[^\s]+)/i);
          if (match && match[1] && !urlOpened) {
            urlOpened = true;
            this.log('info', `פותח דפדפן לאימות OAuth: ${match[1]}`);
            if (this.onOpenUrlCallback) {
              this.onOpenUrlCallback(match[1]);
            }
          }
        };

        proc.stdout.on('data', checkOutput);
        proc.stderr.on('data', checkOutput);

        proc.on('close', (code) => {
          if (code === 0) {
            this.log('info', `החשבון "${name}" נוצר בהצלחה ב-Rclone!`);
            this.engineConfigChanged();
            resolve(true);
          } else {
            this.log('error', `יצירת החשבון נכשלה עם קוד יציאה ${code}`);
            reject(new Error(`ההרשאה נכשלה או בוטלה (קוד: ${code})`));
          }
        });

        proc.on('error', (err) => {
          this.log('error', `שגיאת הרצה: ${err.message}`);
          reject(err);
        });
      });
    }

    // Direct write fallback
    const confDir = path.dirname(this.configPath);
    await fs.promises.mkdir(confDir, { recursive: true });
    let block = `\n[${name}]\ntype = ${type}\n`;
    for (const [k, v] of Object.entries(params)) {
      if (v) block += `${k} = ${v}\n`;
    }
    await fs.promises.appendFile(this.configPath, block, 'utf-8');
    this.log('info', `החשבון ${name} נשמר בקובץ ${this.configPath}`);
    return true;
  }

  public async createUnionRemote(name: string, upstreams: string[], policy: string = 'mfs'): Promise<boolean> {
    const cleanName = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const formattedUpstreams = upstreams
      .map((u) => (u.endsWith(':') ? u : `${u}:`))
      .join(' ');

    return this.createRemote(cleanName, 'union', {
      upstreams: formattedUpstreams,
      create_policy: policy,
      action_policy: 'epall',
      search_policy: 'ff',
    });
  }

  /**
   * Put a personal Google client_id/secret on an existing Drive account and sign in again in the browser.
   * The old keys are restored if the new sign-in fails or is cancelled, so the account never ends up broken.
   */
  public async updateRemoteKey(name: string, clientId: string, clientSecret: string): Promise<boolean> {
    if (!this.isDetected) throw new Error('Rclone CLI אינו זמין');
    const safe = (v: string) => typeof v === 'string' && v.length > 0 && v.length < 512 && !/[\s=]/.test(v);
    if (!name || name.startsWith('-') || !safe(clientId) || !safe(clientSecret)) throw new Error('פרטי המפתח אינם תקינים');

    let old = { client_id: '', client_secret: '' };
    try {
      const { stdout } = await execFileAsync(this.rclonePath, ['config', 'dump'], { env: process.env });
      const dump = JSON.parse(stdout);
      if (!dump[name]) throw new Error('החשבון לא נמצא');
      old = { client_id: dump[name].client_id || '', client_secret: dump[name].client_secret || '' };
    } catch (e: any) {
      if (e?.message === 'החשבון לא נמצא') throw e;
    }

    this.log('command', `החלפת מפתח Google בחשבון [${name}]`);
    await execFileAsync(this.rclonePath, ['config', 'update', name, `client_id=${clientId}`, `client_secret=${clientSecret}`, '--non-interactive'], { env: process.env });

    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(this.rclonePath, ['config', 'reconnect', `${name}:`, '--auto-confirm'], { env: process.env });
        let urlOpened = false;
        const timer = setTimeout(() => { proc.kill(); reject(new Error('ההתחברות לקחה יותר מדי זמן')); }, 5 * 60 * 1000);
        const onData = (data: Buffer) => {
          const text = data.toString();
          const match = text.match(/(http:\/\/127\.0\.0\.1:\d+[^\s]*|http:\/\/localhost:\d+[^\s]*)/i);
          if (match && !urlOpened) {
            urlOpened = true;
            this.log('info', 'פותח דפדפן לאימות מחדש');
            this.onOpenUrlCallback?.(match[1]);
          }
        };
        proc.stdout.on('data', onData);
        proc.stderr.on('data', onData);
        proc.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`ההרשאה נכשלה או בוטלה (קוד: ${code})`)); });
        proc.on('error', (err) => { clearTimeout(timer); reject(err); });
      });
    } catch (e) {
      await execFileAsync(this.rclonePath, ['config', 'update', name, `client_id=${old.client_id}`, `client_secret=${old.client_secret}`, '--non-interactive'], { env: process.env }).catch(() => {});
      this.log('error', `החלפת המפתח נכשלה, הוחזר המפתח הקודם לחשבון [${name}]`);
      throw e;
    }
    this.log('info', `המפתח בחשבון [${name}] הוחלף בהצלחה`);
    this.engineConfigChanged();
    return true;
  }

  public async deleteRemote(name: string): Promise<boolean> {
    this.log('command', `מחיקת חשבון: [${name}]`);
    if (this.isDetected) {
      try {
        await execFileAsync(this.rclonePath, ['config', 'delete', name], { env: process.env });
        this.log('info', `החשבון ${name} נמחק בהצלחה`);
        this.engineConfigChanged();
        return true;
      } catch (err: any) {
        this.log('error', `שגיאה במחיקת חשבון דרך CLI: ${err.message}`);
      }
    }

    if (fs.existsSync(this.configPath)) {
      const content = await fs.promises.readFile(this.configPath, 'utf-8');
      const regex = new RegExp(`\\[${name}\\][\\s\\S]*?(?=\\n\\[|$)`, 'g');
      const updated = content.replace(regex, '').trim();
      await fs.promises.writeFile(this.configPath, updated + '\n', 'utf-8');
      this.log('info', `החשבון ${name} הוסר מקובץ ${this.configPath}`);
      return true;
    }

    return false;
  }

  public async readConfigContent(): Promise<string> {
    if (fs.existsSync(this.configPath)) {
      return await fs.promises.readFile(this.configPath, 'utf-8');
    }
    return '';
  }

  public async writeConfigContent(content: string): Promise<boolean> {
    const confDir = path.dirname(this.configPath);
    await fs.promises.mkdir(confDir, { recursive: true });
    await fs.promises.writeFile(this.configPath, content, 'utf-8');
    this.log('info', `קובץ ההגדרות עודכן בהצלחה`);
    this.engineConfigChanged();
    return true;
  }

  public async getRemoteConfig(remoteName: string): Promise<Record<string, string> | null> {
    if (!fs.existsSync(this.configPath)) return null;
    try {
      const content = await fs.promises.readFile(this.configPath, 'utf-8');
      const lines = content.split('\n');
      let currentSection = '';
      const config: Record<string, string> = {};

      for (const line of lines) {
        const trimmed = line.trim();
        const sectionMatch = trimmed.match(/^\[(.*)\]$/);
        if (sectionMatch) {
          currentSection = sectionMatch[1];
          continue;
        }
        if (currentSection === remoteName) {
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx !== -1) {
            const key = trimmed.slice(0, eqIdx).trim();
            const val = trimmed.slice(eqIdx + 1).trim();
            config[key] = val;
          }
        }
      }
      return Object.keys(config).length > 0 ? config : null;
    } catch {
      return null;
    }
  }

  public startTransfer(
    task: TransferTask,
    settings: {
      transfers: number;
      checkers: number;
      retries: number;
      checksum: boolean;
      bwlimitDownload: string;
      bwlimitUpload: string;
      bwSchedule?: BwSchedule;
      fastList: boolean;
    }
  ) {
    this.log('command', `התחלת העברה: ${task.name} מ-[${task.srcRemote}:${task.srcPath}] ל-[${task.dstRemote}:${task.dstPath}]`);

    if (!this.isDetected) {
      const err = 'לא ניתן לבצע העברה ללא מנוע Rclone פעיל במערכת.';
      this.log('error', err);
      this.onProgressCallback?.({
        id: task.id,
        taskName: task.name,
        status: 'failed',
        error: err,
        speed: '0 B/s',
        speedBytes: 0,
      });
      return;
    }

    const isSrcLocal = this.isLocalRemote(task.srcRemote);
    const isDstLocal = this.isLocalRemote(task.dstRemote);

    // Sanitize local and cloud paths across macOS, Windows, and Linux
    const normalizedSrcPath = isSrcLocal
      ? this.sanitizeLocalPath(task.srcPath)
      : this.cleanCloudPath(task.srcPath);

    const normalizedDstPath = isDstLocal
      ? this.sanitizeLocalPath(task.dstPath)
      : this.cleanCloudPath(task.dstPath);

    // 1. Pre-flight checks for local source (upload or local-to-local)
    if (isSrcLocal) {
      if (!fs.existsSync(normalizedSrcPath)) {
        const errorMsg = `הקובץ או התיקייה המקומיים לא נמצאו בנתיב: ${normalizedSrcPath}`;
        this.log('error', errorMsg);
        this.onProgressCallback?.({
          id: task.id,
          taskName: task.name,
          status: 'failed',
          error: errorMsg,
          speed: '0 B/s',
          speedBytes: 0,
        });
        return;
      }
      try {
        fs.accessSync(normalizedSrcPath, fs.constants.R_OK);
      } catch (accessErr: any) {
        const permMsg = this.formatPermissionError(normalizedSrcPath, accessErr);
        this.log('error', permMsg);
        this.onProgressCallback?.({
          id: task.id,
          taskName: task.name,
          status: 'failed',
          error: permMsg,
          speed: '0 B/s',
          speedBytes: 0,
        });
        return;
      }
    }

    // 2. Pre-flight checks for local destination (download or local-to-local)
    if (isDstLocal) {
      const dstDir = (task.isDir === false) ? path.dirname(normalizedDstPath) : normalizedDstPath;
      try {
        fs.mkdirSync(dstDir, { recursive: true });
        fs.accessSync(dstDir, fs.constants.W_OK);
      } catch (accessErr: any) {
        const permMsg = this.formatPermissionError(dstDir, accessErr);
        this.log('error', permMsg);
        this.onProgressCallback?.({
          id: task.id,
          taskName: task.name,
          status: 'failed',
          error: permMsg,
          speed: '0 B/s',
          speedBytes: 0,
        });
        return;
      }
    }

    // Determine whether source is directory or single file
    let isSingleFile = false;
    if (task.isDir === true) {
      isSingleFile = false;
    } else if (task.isDir === false) {
      isSingleFile = true;
    } else if (isSrcLocal) {
      try {
        const stat = fs.statSync(normalizedSrcPath);
        isSingleFile = !stat.isDirectory();
      } catch {
        isSingleFile = true;
      }
    }

    // Folder sync (after the user saw the dry run): a whole folder, changed files are updated too
    if (task.syncMode) {
      const problem = this.syncProblem(task.srcRemote, task.srcPath, task.dstRemote, task.dstPath, task.syncMode);
      if (problem) {
        this.onProgressCallback?.({ id: task.id, taskName: task.name, status: 'failed', error: `blocked:${problem}`, speed: '0 B/s', speedBytes: 0 });
        return;
      }
      isSingleFile = false;
    }

    // Select correct rclone operation
    let operation: string = task.syncMode ? (task.syncMode === 'mirror' ? 'sync' : task.syncMode === 'move' ? 'move' : 'copy') : (task.operation || (isSingleFile ? 'copyto' : 'copy'));
    if (isSingleFile) {
      if (operation === 'copy') operation = 'copyto';
      else if (operation === 'move') operation = 'moveto';
    } else {
      if (operation === 'copyto') operation = 'copy';
      else if (operation === 'moveto') operation = 'move';
    }

    const src = isSrcLocal ? normalizedSrcPath : `${task.srcRemote}:${normalizedSrcPath}`;
    const dst = isDstLocal ? normalizedDstPath : `${task.dstRemote}:${normalizedDstPath}`;

    const args = [
      operation,
      src,
      dst,
      `--transfers=${settings.transfers || 8}`,
      `--checkers=${settings.checkers || 16}`,
      `--retries=${settings.retries || 3}`,
      '--drive-chunk-size=64M',
      '--buffer-size=32M',
      '--stats=1s',
      '--stats-log-level=NOTICE',
      '--use-json-log',
    ];

    if (settings.checksum) {
      args.push('--checksum');
    }

    const bw = buildBwLimit(settings);
    if (bw) args.push(`--bwlimit=${bw}`);

    if (isSingleFile) {
      // Optimization: skip scanning destination directory tree for single files
      args.push('--no-traverse');
      args.push('--no-check-dest');
    } else {
      // Optimization: fast-list for directory trees
      args.push('--fast-list');
    }

    // plain copies never overwrite; a sync updates changed files (that is what the user approved in the preview)
    if (!task.syncMode) args.push('--ignore-existing');
    if (task.syncMode) args.push(...this.filterArgs(task.filters));

    this.log('command', `הפעלת פקודה: ${this.rclonePath} ${args.join(' ')}`);

    const proc = spawn(this.rclonePath, args, { env: process.env });
    this.activeProcesses.set(task.id, proc);

    let lastErrorCaptured = '';

    proc.stdout.on('data', (data) => {
      this.parseRcloneOutput(task.id, data.toString(), (err) => {
        if (err) lastErrorCaptured = err;
      });
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString();
      this.parseRcloneOutput(task.id, text, (err) => {
        if (err) lastErrorCaptured = err;
      });
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (
          trimmed &&
          (trimmed.includes('ERROR') ||
            trimmed.includes('Failed to') ||
            trimmed.includes('permission denied') ||
            trimmed.includes('operation not permitted') ||
            trimmed.includes('no such file'))
        ) {
          lastErrorCaptured = trimmed;
        }
      }
    });

    proc.on('close', (code) => {
      this.activeProcesses.delete(task.id);
      if (code === 0) {
        this.log('info', `ההעברה הושלמה בהצלחה: ${task.name}`);
        this.onProgressCallback?.({
          id: task.id,
          taskName: task.name,
          status: 'completed',
          percentage: 100,
          speed: '0 B/s',
          speedBytes: 0,
          eta: 'הסתיים',
          subFiles: [],
        });
      } else {
        const formattedErr = this.formatRcloneError(lastErrorCaptured || `קוד יציאה ${code}`, task);
        this.log('error', formattedErr);
        this.onProgressCallback?.({
          id: task.id,
          taskName: task.name,
          status: 'failed',
          error: formattedErr,
          speed: '0 B/s',
          speedBytes: 0,
        });
      }
    });

    proc.on('error', (err) => {
      this.activeProcesses.delete(task.id);
      const permMsg = this.formatPermissionError(normalizedSrcPath, err);
      this.log('error', `שגיאת תהליך: ${permMsg}`);
      this.onProgressCallback?.({
        id: task.id,
        taskName: task.name,
        status: 'failed',
        error: permMsg,
      });
    });
  }

  private parseRcloneOutput(taskId: string, output: string, onError?: (err: string) => void) {
    const lines = output.split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const json = JSON.parse(line);
        if (json.level === 'error' || json.error) {
          const errMsg = json.msg || json.error || '';
          if (errMsg && onError) onError(errMsg);
        }
        if (json.stats) {
          const stats = json.stats;
          const bytes = stats.bytes || 0;
          const totalBytes = stats.totalBytes || 1;
          const percentage = Math.min(100, Math.round((bytes / totalBytes) * 100));
          const speedBytes = stats.speed || 0;
          const eta = stats.eta != null ? formatEtaHebrew(stats.eta) : '--';
          const transfersCount = stats.transfers || 0;
          const totalTransfersCount = stats.totalTransfers || 0;

          const subFiles: TransferSubFile[] = [];
          if (Array.isArray(stats.transferring)) {
            for (const f of stats.transferring) {
              subFiles.push({
                name: f.name || '',
                size: f.size || 0,
                transferred: f.bytes || 0,
                percentage: f.percentage || 0,
                speed: f.speed ? `${(f.speed / (1024 * 1024)).toFixed(2)} MB/s` : undefined,
                eta: f.eta != null ? formatEtaHebrew(f.eta) : undefined,
                status: 'transferring',
              });
            }
          }

          this.onProgressCallback?.({
            id: taskId,
            status: 'running',
            transferred: bytes,
            size: totalBytes,
            percentage,
            speedBytes,
            speed: `${(speedBytes / (1024 * 1024)).toFixed(2)} MB/s`,
            eta,
            transfersCount,
            totalTransfersCount,
            subFiles,
          });
        }
      } catch {
        const trimmed = line.trim();
        if (trimmed.includes('ERROR') || trimmed.includes('Failed to')) {
          if (onError) onError(trimmed);
        }
        this.log('info', `[Rclone] ${trimmed}`);
      }
    }
  }

  public pauseTransfer(taskId: string) {
    const proc = this.activeProcesses.get(taskId);
    if (proc && proc.kill) {
      proc.kill('SIGSTOP');
      this.onProgressCallback?.({ id: taskId, status: 'paused', speed: '0 B/s', speedBytes: 0 });
      this.log('info', `משימה הושהתה: ${taskId}`);
    }
  }

  public resumeTransfer(taskId: string) {
    const proc = this.activeProcesses.get(taskId);
    if (proc && proc.kill) {
      proc.kill('SIGCONT');
      this.onProgressCallback?.({ id: taskId, status: 'running' });
      this.log('info', `משימה חודשה: ${taskId}`);
    }
  }

  public cancelTransfer(taskId: string) {
    const proc = this.activeProcesses.get(taskId);
    if (proc && proc.kill) {
      proc.kill('SIGTERM');
      this.activeProcesses.delete(taskId);
      this.onProgressCallback?.({ id: taskId, status: 'cancelled', speed: '0 B/s', speedBytes: 0 });
      this.log('warn', `משימה בוטלה: ${taskId}`);
    }
  }

  private guessMimeType(name: string): string {
    const ext = path.extname(name).toLowerCase();
    const map: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.webp': 'image/webp',
      '.mp4': 'video/mp4',
      '.mov': 'video/quicktime',
      '.mp3': 'audio/mpeg',
      '.pdf': 'application/pdf',
      '.zip': 'application/zip',
      '.tar': 'application/x-tar',
      '.gz': 'application/gzip',
      '.json': 'application/json',
      '.txt': 'text/plain',
      '.md': 'text/markdown',
    };
    return map[ext] || 'application/octet-stream';
  }
}
