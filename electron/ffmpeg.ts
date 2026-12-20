import fs from 'fs';
import os from 'os';
import path from 'path';
import https from 'https';
import crypto from 'crypto';
import { execFile } from 'child_process';
import extractZip from 'extract-zip';

export type FfmpegStage = 'version' | 'download' | 'verify' | 'unpack' | 'done';
type Get = (url: string, dest?: string, onProgress?: (done: number, total: number) => void) => Promise<string>;
type Log = (level: 'info' | 'error' | 'command', msg: string) => void;

const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

/** Where ffmpeg is usually installed by hand (Homebrew, system packages). */
const systemCandidates = (): string[] => process.platform === 'win32'
  ? [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', exeName),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', exeName),
    path.join(os.homedir(), 'scoop', 'shims', exeName),
    'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
  ]
  : ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', '/snap/bin/ffmpeg', `${os.homedir()}/.local/bin/ffmpeg`];

/** The 307 target of a "latest" link, without downloading it (so its matching .sha256 can be fetched). */
const redirectTarget = (url: string): Promise<string> => new Promise((resolve, reject) => {
  https.get(url, { headers: { 'User-Agent': 'reclone-pro' } }, (res) => {
    res.resume();
    const loc = res.headers.location;
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) resolve(new URL(loc, url).toString());
    else reject(new Error(`HTTP ${res.statusCode}`));
  }).on('error', reject);
});

const sha256File = (file: string): Promise<string> => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

/**
 * ffmpeg is used for video thumbnails and for converting video / sound. It is not shipped inside the app (size and licence):
 * the app uses one that is already on the computer, or downloads a ready-made build into its own folder on request.
 *   macOS and Linux: builds by Martin Riedl (ffmpeg.martin-riedl.de), each with its own .sha256 file.
 *   Windows: BtbN's FFmpeg-Builds on GitHub, checked against the release's checksums.sha256.
 * The download is checked before anything is unpacked.
 */
export class FfmpegManager {
  constructor(private getUserData: () => string, private get: Get, private log: Log) {}

  private ownDir() { return path.join(this.getUserData(), 'bin', 'ffmpeg'); }
  ownPath() { return path.join(this.ownDir(), exeName); }

  /** The ffmpeg to run: the one the app downloaded, else one installed on the computer, else the bare name (PATH). */
  path(): string {
    const own = this.ownPath();
    if (fs.existsSync(own)) return own;
    return systemCandidates().find((p) => p && fs.existsSync(p)) || exeName;
  }

  status(): Promise<{ found: boolean; path: string; version: string; own: boolean }> {
    const p = this.path();
    return new Promise((resolve) => {
      execFile(p, ['-version'], { timeout: 8000 }, (err, stdout) => {
        // "9.1-https://www.martin-riedl.de" -> "9.1"
        const version = (String(stdout || '').split('\n')[0].match(/ffmpeg version (\S+)/)?.[1] || '').replace(/-https?:.*$/, '');
        resolve({ found: !err && !!version, path: p, version, own: p === this.ownPath() });
      });
    });
  }

  private async pickBuild(): Promise<{ url: string; expected: () => Promise<string>; label: string }> {
    const arch = os.arch();
    if (process.platform === 'win32') {
      if (arch !== 'x64' && arch !== 'arm64') throw new Error(`No ready-made ffmpeg for Windows ${arch}`);
      const flavour = arch === 'arm64' ? 'winarm64' : 'win64';
      const rel = JSON.parse(await this.get('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest'));
      const assets: Array<{ name: string; browser_download_url: string }> = rel.assets || [];
      const re = new RegExp(`^ffmpeg-n(\\d+(?:\\.\\d+)*)-latest-${flavour}-gpl-shared-[\\d.]+\\.zip$`);
      const stable = assets
        .map((a) => ({ a, v: a.name.match(re)?.[1] }))
        .filter((x) => x.v)
        .sort((x, y) => y.v!.localeCompare(x.v!, undefined, { numeric: true }))[0]?.a;
      const asset = stable || assets.find((a) => a.name === `ffmpeg-master-latest-${flavour}-gpl-shared.zip`);
      const sums = assets.find((a) => a.name === 'checksums.sha256');
      if (!asset || !sums) throw new Error('The ffmpeg release list did not contain a Windows build');
      return {
        url: asset.browser_download_url, label: asset.name,
        expected: async () => (await this.get(sums.browser_download_url)).split('\n').find((l) => l.trim().endsWith(asset.name))?.trim().split(/\s+/)[0] || '',
      };
    }
    const osName = process.platform === 'darwin' ? 'macos' : process.platform === 'linux' ? 'linux' : '';
    const a = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'amd64' : '';
    if (!osName || !a) throw new Error(`No ready-made ffmpeg for ${process.platform} ${arch}`);
    const url = await redirectTarget(`https://ffmpeg.martin-riedl.de/redirect/latest/${osName}/${a}/release/ffmpeg.zip`);
    if (!url.startsWith('https://ffmpeg.martin-riedl.de/')) throw new Error('Unexpected download address');
    return { url, label: url.split('/').slice(-2).join('/'), expected: async () => (await this.get(`${url}.sha256`)).trim().split(/\s+/)[0] || '' };
  }

  async install(onProgress?: (p: { stage: FfmpegStage; percent: number }) => void): Promise<{ success: boolean; message: string; path?: string }> {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reclone-ffmpeg-'));
    const zip = path.join(work, 'ffmpeg.zip');
    try {
      onProgress?.({ stage: 'version', percent: 0 });
      const build = await this.pickBuild();
      this.log('command', `Downloading ffmpeg: ${build.url}`);
      await this.get(build.url, zip, (d, t) => onProgress?.({ stage: 'download', percent: t ? Math.round((d / t) * 100) : 0 }));

      onProgress?.({ stage: 'verify', percent: 100 });
      const expected = (await build.expected()).toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('No checksum was published for the download');
      if ((await sha256File(zip)) !== expected) throw new Error('The downloaded file does not match its checksum, so it was discarded');

      onProgress?.({ stage: 'unpack', percent: 100 });
      const x = path.join(work, 'x');
      fs.mkdirSync(x, { recursive: true });
      await extractZip(zip, { dir: path.resolve(x) });
      let found = '';
      const walk = (dir: string) => { for (const f of fs.readdirSync(dir)) { const full = path.join(dir, f); if (fs.statSync(full).isDirectory()) walk(full); else if (f === exeName) found = full; } };
      walk(x);
      if (!found) throw new Error(`${exeName} was not found inside the download`);

      // replace the old copy; on Windows the DLLs next to ffmpeg.exe come along
      const dir = this.ownDir();
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const from = path.dirname(found);
      for (const f of fs.readdirSync(from)) {
        if (f === exeName || (process.platform === 'win32' && f.toLowerCase().endsWith('.dll'))) fs.copyFileSync(path.join(from, f), path.join(dir, f));
      }
      if (process.platform !== 'win32') fs.chmodSync(this.ownPath(), 0o755);

      const st = await this.status();
      onProgress?.({ stage: 'done', percent: 100 });
      if (!st.found || !st.own) return { success: false, message: 'ffmpeg was unpacked but could not be started', path: this.ownPath() };
      this.log('info', `ffmpeg ${st.version} is ready (${build.label})`);
      return { success: true, message: st.version, path: st.path };
    } catch (err: any) {
      this.log('error', `ffmpeg download failed: ${err?.message || err}`);
      return { success: false, message: err?.message || 'Download failed' };
    } finally {
      try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}
