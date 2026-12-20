import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import net from 'net';
import crypto from 'crypto';
import fs from 'fs';
import { execFileSync } from 'child_process';

/** The engine could not be reached (not started, crashed, timed out). The caller should fall back to the command line. */
export class RcdUnavailable extends Error {
  constructor(message: string) { super(message); this.name = 'RcdUnavailable'; }
}

/** Rclone answered, but with an error about the request itself (folder not found, quota, permission...). Not a reason to fall back. */
export class RcdRequestError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.name = 'RcdRequestError'; this.status = status; }
}

type Log = (level: 'info' | 'warn' | 'error' | 'command', message: string) => void;

/**
 * One long-lived `rclone rcd` process that answers requests over local HTTP.
 * Why: the Google connection, the login token and rclone's folder knowledge stay in memory between requests,
 * instead of being rebuilt by a fresh rclone process for every click.
 *
 * Safety: it listens on 127.0.0.1 only, on a random port, and every request needs a random password that exists
 * only in this process and in the child's environment (never on the command line).
 */
export class RcdEngine {
  private proc?: ChildProcess;
  private port = 0;
  private readonly user = 'reclone';
  private pass = '';
  private starting?: Promise<void>;
  private enabled = true;
  private failures = 0;
  private lastFailureAt = 0;

  constructor(
    private readonly getBinary: () => string,
    private readonly getConfigPath: () => string,
    private readonly log: Log,
    private readonly getPidFile: () => string = () => '',
  ) {}

  /** If the app was killed without a clean exit, its engine may still be running: stop that leftover (Mac and Linux). */
  private killLeftover() {
    const file = this.getPidFile();
    if (!file || process.platform === 'win32') return;
    try {
      const old = Number(fs.readFileSync(file, 'utf8').trim());
      if (old > 1) {
        const cmd = execFileSync('ps', ['-p', String(old), '-o', 'command='], { encoding: 'utf8' });
        if (/rclone/.test(cmd) && /\brcd\b/.test(cmd)) process.kill(old, 'SIGTERM');
      }
    } catch { /* nothing left over */ }
    try { fs.unlinkSync(file); } catch { /* none */ }
  }

  private writePid(pid?: number) {
    const file = this.getPidFile();
    if (!file || !pid) return;
    try { fs.writeFileSync(file, String(pid)); } catch { /* not critical */ }
  }

  isRunning() { return !!this.proc && this.port > 0; }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.stop();
  }

  /** Start in the background (safe to call many times). Never throws. */
  warmUp() { this.ensureStarted().catch(() => {}); }

  /** Stop the process. The next call starts a fresh one (used after the account list or a key changed). */
  stop() {
    const p = this.proc;
    const pidFile = this.getPidFile();
    if (p && pidFile) { try { fs.unlinkSync(pidFile); } catch { /* none */ } }
    this.proc = undefined;
    this.port = 0;
    this.starting = undefined;
    if (p && !p.killed) { try { p.kill(); } catch { /* already gone */ } }
  }

  private freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address() as net.AddressInfo;
        srv.close(() => resolve(port));
      });
    });
  }

  private ensureStarted(): Promise<void> {
    if (!this.enabled) return Promise.reject(new RcdUnavailable('disabled'));
    if (this.isRunning()) return Promise.resolve();
    if (this.starting) return this.starting;
    // after repeated failures do not retry for a while: the command line is used meanwhile
    if (this.failures >= 3 && Date.now() - this.lastFailureAt < 60_000) return Promise.reject(new RcdUnavailable('recently failed'));

    this.starting = (async () => {
      this.killLeftover();
      const bin = this.getBinary();
      const port = await this.freePort();
      const pass = crypto.randomBytes(24).toString('hex');
      // --rc-serve: files can be read (streamed, with byte ranges) straight from the clouds, behind the same password
      const args = ['rcd', '--rc-addr', `127.0.0.1:${port}`, '--rc-serve'];
      const cfg = this.getConfigPath();
      if (cfg) args.push('--config', cfg);

      const proc = spawn(bin, args, {
        env: { ...process.env, RCLONE_RC_USER: this.user, RCLONE_RC_PASS: pass },
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let tail = '';
      proc.stderr?.on('data', (d: Buffer) => { tail = (tail + d.toString()).slice(-600); });
      const exited = new Promise<never>((_, reject) => {
        proc.once('error', (e) => reject(new RcdUnavailable(e.message)));
        proc.once('exit', (code) => reject(new RcdUnavailable(`rcd exited (${code}) ${tail.trim().split('\n').pop() || ''}`)));
      });
      exited.catch(() => {});
      proc.on('exit', () => { if (this.proc === proc) { this.proc = undefined; this.port = 0; } });

      this.writePid(proc.pid);
      this.proc = proc;
      this.port = port;
      this.pass = pass;

      // wait until it answers
      const deadline = Date.now() + 8000;
      for (;;) {
        try {
          await Promise.race([this.rawCall('rc/noop', {}, 1500), exited]);
          break;
        } catch (e) {
          if (this.proc !== proc || Date.now() > deadline) { this.stop(); throw e instanceof RcdUnavailable ? e : new RcdUnavailable('rcd did not start in time'); }
          await new Promise((r) => setTimeout(r, 80));
        }
      }
      this.failures = 0;
      this.log('info', `מנוע Rclone מהיר פעיל ברקע (פורט ${port})`);
    })().catch((e) => {
      this.failures += 1;
      this.lastFailureAt = Date.now();
      this.starting = undefined;
      throw e;
    }).finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private rawCall<T>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const body = JSON.stringify(params ?? {});
      const req = http.request({
        host: '127.0.0.1',
        port: this.port,
        path: `/${method}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: 'Basic ' + Buffer.from(`${this.user}:${this.pass}`).toString('base64'),
        },
        timeout: timeoutMs,
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = {};
          try { json = text ? JSON.parse(text) : {}; } catch { /* not json */ }
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve(json as T);
          else if (res.statusCode === 401) reject(new RcdUnavailable('auth rejected'));
          else reject(new RcdRequestError(String(json.error || text || `HTTP ${res.statusCode}`), res.statusCode || 500));
        });
      });
      req.on('timeout', () => { req.destroy(); reject(new RcdUnavailable('timeout')); });
      req.on('error', (e) => reject(new RcdUnavailable(e.message)));
      req.write(body);
      req.end();
    });
  }

  /**
   * Call a rclone remote-control method, e.g. `operations/list`.
   * Throws RcdUnavailable when the engine is not usable (caller falls back), RcdRequestError for real errors.
   */
  /** Address and password for reading a cloud file directly (used by the preview to stream video, sound, PDF and pictures). */
  async serveEndpoint(): Promise<{ base: string; authorization: string }> {
    await this.ensureStarted();
    return { base: `http://127.0.0.1:${this.port}`, authorization: 'Basic ' + Buffer.from(`${this.user}:${this.pass}`).toString('base64') };
  }

  async call<T = any>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> {
    await this.ensureStarted();
    try {
      return await this.rawCall<T>(method, params, timeoutMs);
    } catch (e) {
      if (e instanceof RcdUnavailable) {
        // a dead or stuck process must not be reused
        this.log('warn', `מנוע הרקע לא הגיב (${e.message}), עוברים זמנית לפקודות רגילות`);
        this.stop();
      }
      throw e;
    }
  }
}
