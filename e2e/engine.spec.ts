import { test, expect, _electron as electron, ElectronApplication, Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Tests the background engine (rclone rcd) with a throw-away rclone config: an "alias" remote that points at a folder on
// this computer. The app treats it like a cloud account, so the cloud code path runs, without touching any real account.
const ROOT = '/tmp/reclone-engine-e2e';
const DATA = path.join(ROOT, 'data');
const CONF = path.join(ROOT, 'rclone.conf');

const hasFfmpeg = (() => { try { execSync('which ffmpeg', { stdio: 'ignore' }); return true; } catch { return false; } })();

const reset = () => {
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(path.join(DATA, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'file1.txt'), 'hello');
  fs.writeFileSync(path.join(DATA, 'doc.mov'), 'pretend this is a video'); // used for the zip / extract tests
  fs.writeFileSync(path.join(DATA, 'sub', 'inner.txt'), 'inner');
  if (hasFfmpeg) { // tiny media files to convert
    execSync(`ffmpeg -loglevel error -y -f lavfi -i testsrc=size=64x64 -frames:v 1 '${path.join(DATA, 'pic.png')}'`);
    execSync(`ffmpeg -loglevel error -y -f lavfi -i testsrc=duration=1:size=64x64:rate=5 -f lavfi -i sine=duration=1 -shortest -pix_fmt yuv420p '${path.join(DATA, 'clip.mp4')}'`);
  }
  fs.writeFileSync(CONF, `[e2e_cloud]\ntype = alias\nremote = ${DATA}\n`);
};

const profiles: string[] = [];
test.afterAll(() => { for (const p of profiles) fs.rmSync(p, { recursive: true, force: true }); });

/** Every launch gets its own throw-away profile (never the real app's), unless a profile folder is passed to reuse. */
async function launch(extraEnv: Record<string, string> = {}, clearData = true, profile?: string) {
  const profileDir = profile ?? fs.mkdtempSync(path.join(os.tmpdir(), 'reclone-e2e-profile-'));
  if (!profiles.includes(profileDir)) profiles.push(profileDir);
  const env = { ...process.env, RCLONE_CONFIG: CONF, ...extraEnv } as Record<string, string>;
  delete env.NODE_ENV;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${profileDir}`], cwd: process.cwd(), env });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  if (clearData) {
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
  }
  return { app, page, profileDir };
}

const engineChildren = (app: ElectronApplication) => {
  const mainPid = app.process().pid;
  const lines = execSync('ps -ax -o pid=,ppid=,command=').toString().split('\n');
  return lines
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m && Number(m[2]) === mainPid && /rclone/.test(m[3]) && /\brcd\b/.test(m[3]))
    .map((m) => Number(m[1]));
};

const cloudPane = (page: Page) => page.locator('div[tabindex="0"]').first();
const crow = (page: Page, name: string) => cloudPane(page).locator('[data-path]').filter({ hasText: name }).first();
const openLogs = async (page: Page) => {
  if (!(await page.getByRole('region', { name: 'יומן Rclone' }).isVisible())) await page.getByRole('button', { name: 'יומן', exact: true }).click();
  return page.getByRole('region', { name: 'יומן Rclone' });
};

test.describe('background engine on', () => {
  let app: ElectronApplication;
  let page: Page;
  test.beforeAll(async () => { reset(); ({ app, page } = await launch()); });
  test.afterAll(async () => { await app?.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
  test.beforeEach(async () => {
    // each test starts on the test account; if that is not the case we stop instead of touching a real folder
    const header = cloudPane(page).getByRole('button', { name: 'e2e_cloud', exact: true });
    if (!(await header.isVisible())) await page.locator('div.w-60').getByRole('button', { name: /e2e_cloud/ }).click();
    await expect(header).toBeVisible();
  });

  test('lists a cloud-type account, and a background rclone process is running', async () => {
    await page.locator('div.w-60').getByRole('button', { name: /e2e_cloud/ }).click();
    await expect(crow(page, 'file1.txt')).toBeVisible({ timeout: 15000 });
    await expect(crow(page, 'sub')).toBeVisible();
    expect(engineChildren(app).length).toBe(1);
    const logs = await openLogs(page);
    await expect(logs.getByText(/מנוע Rclone מהיר פעיל ברקע/).first()).toBeVisible();
  });

  test('create folder and delete go through the engine', async () => {
    await page.getByRole('button', { name: 'תיקייה חדשה' }).first().click();
    await page.keyboard.type('made-here');
    await page.keyboard.press('Enter');
    await expect.poll(() => fs.existsSync(path.join(DATA, 'made-here')), { timeout: 20000 }).toBe(true);
    await expect(crow(page, 'made-here')).toBeVisible();
    await crow(page, 'file1.txt').click({ button: 'right' });
    await page.getByRole('button', { name: 'מחק', exact: true }).last().click();
    await page.getByRole('button', { name: 'מחק', exact: true }).last().click(); // the confirmation button
    await expect.poll(() => fs.existsSync(path.join(DATA, 'file1.txt')), { timeout: 20000 }).toBe(false);
  });

  test('folder info reads the size through the engine', async () => {
    await crow(page, 'sub').click({ button: 'right' });
    await page.getByRole('button', { name: 'מידע על הפריט', exact: true }).last().click();
    const d = page.getByRole('dialog', { name: 'מידע' });
    await expect(d.getByText(/1 קבצים/)).toBeVisible({ timeout: 15000 });
    await page.keyboard.press('Escape');
  });

  test('cloud: zip a single file (no extra folder inside), zip again gets a new name, extract goes to a new folder', async () => {
    test.setTimeout(90000);
    await crow(page, 'doc.mov').click({ button: 'right' });
    await page.getByRole('button', { name: 'דחוס ל-ZIP', exact: true }).last().click();
    await expect.poll(() => fs.existsSync(path.join(DATA, 'doc.mov.zip')), { timeout: 40000 }).toBe(true);
    const listing = execSync(`unzip -Z1 '${path.join(DATA, 'doc.mov.zip')}'`).toString().trim().split('\n');
    expect(listing).toEqual(['doc.mov']); // just the file, not "doc.mov/doc.mov"
    await expect(crow(page, 'doc.mov.zip')).toBeVisible({ timeout: 20000 }); // the list has caught up

    await crow(page, 'doc.mov').click({ button: 'right' });
    await page.getByRole('button', { name: 'דחוס ל-ZIP', exact: true }).last().click();
    await expect.poll(() => fs.existsSync(path.join(DATA, 'doc.mov 2.zip')), { timeout: 40000 }).toBe(true); // the first zip is not overwritten
    await expect(crow(page, 'doc.mov 2.zip')).toBeVisible({ timeout: 20000 });

    // extracting "doc.mov.zip" must not try to create a folder called "doc.mov" (a file with that name exists)
    await crow(page, 'doc.mov.zip').click({ button: 'right' });
    await page.getByRole('button', { name: 'חלץ כאן', exact: true }).last().click();
    await expect.poll(() => fs.existsSync(path.join(DATA, 'doc.mov 2', 'doc.mov')), { timeout: 40000 }).toBe(true);
    expect(fs.statSync(path.join(DATA, 'doc.mov')).isFile()).toBe(true); // the original is untouched
  });

  test('a sharing error is reported, not a crash', async () => {
    await crow(page, 'sub').click({ button: 'right' });
    await page.getByRole('button', { name: 'קישור שיתוף', exact: true }).last().click();
    await expect(page.getByText(/לא הצלחתי|public link|not supported|doesn't support/i).first()).toBeVisible({ timeout: 15000 });
  });

  test('cloud file: convert a picture to JPEG (download, convert, upload next to the original)', async () => {
    test.skip(!hasFfmpeg, 'ffmpeg is needed to create the test picture');
    await crow(page, 'pic.png').click({ button: 'right' });
    await page.getByRole('button', { name: 'המר ל-JPEG', exact: true }).last().click();
    await expect.poll(() => fs.existsSync(path.join(DATA, 'pic.jpg')), { timeout: 60000 }).toBe(true);
    expect(fs.statSync(path.join(DATA, 'pic.jpg')).size).toBeGreaterThan(100);
    expect(fs.existsSync(path.join(DATA, 'pic.png'))).toBe(true); // the original stays
    await expect(crow(page, 'pic.jpg')).toBeVisible({ timeout: 20000 });
  });

  test('cloud file: extract the audio of a video to MP3', async () => {
    test.skip(!hasFfmpeg, 'ffmpeg is needed to create the test video');
    await crow(page, 'clip.mp4').click({ button: 'right' });
    await page.getByRole('button', { name: 'חלץ שמע ל-MP3', exact: true }).last().click();
    await expect.poll(() => fs.existsSync(path.join(DATA, 'clip_converted.mp3')), { timeout: 60000 }).toBe(true);
    expect(fs.statSync(path.join(DATA, 'clip_converted.mp3')).size).toBeGreaterThan(100);
  });

  test('if the engine process dies it is restarted and nothing is lost', async () => {
    const [pid] = engineChildren(app);
    expect(pid).toBeTruthy();
    process.kill(pid, 'SIGKILL');
    await expect.poll(() => engineChildren(app).length).toBe(0);
    // the next requests must still work (first one falls back to the command line, then the engine is started again)
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'רענן', exact: true }).click();
      await expect(crow(page, 'sub')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(500);
    }
    await expect.poll(() => engineChildren(app).length, { timeout: 15000 }).toBe(1);
  });

  test('turning the engine off in Settings stops the process, turning it on starts it again', async () => {
    await page.getByRole('button', { name: 'הגדרות' }).click();
    const d = page.getByRole('dialog', { name: 'הגדרות' });
    await d.getByRole('button', { name: 'ביצועים ורשת' }).click();
    const toggle = d.getByLabel('מנוע רקע מהיר (מומלץ)');
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect.poll(() => engineChildren(app).length).toBe(0);
    await toggle.check();
    await expect.poll(() => engineChildren(app).length, { timeout: 15000 }).toBe(1);
    await page.keyboard.press('Escape');
  });
});

test.describe('background engine disabled by environment (command line only)', () => {
  let app: ElectronApplication;
  let page: Page;
  test.beforeAll(async () => { reset(); ({ app, page } = await launch({ RECLONE_NO_RCD: '1' })); });
  test.afterAll(async () => { await app?.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

  test('everything still works and no engine is started', async () => {
    await page.locator('div.w-60').getByRole('button', { name: /e2e_cloud/ }).click();
    await expect(cloudPane(page).getByRole('button', { name: 'e2e_cloud', exact: true })).toBeVisible();
    await expect(crow(page, 'file1.txt')).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'תיקייה חדשה' }).first().click();
    await page.keyboard.type('cli-made');
    await page.keyboard.press('Enter');
    await expect.poll(() => fs.existsSync(path.join(DATA, 'cli-made')), { timeout: 20000 }).toBe(true);
    expect(engineChildren(app).length).toBe(0);
    const logs = await openLogs(page);
    await expect(logs.getByText(/מנוע Rclone מהיר פעיל/)).toHaveCount(0);
  });
});

test.describe('leftover engine after a crash', () => {
  test('an engine left running by a killed app is stopped by the next start', async () => {
    reset();
    const first = await launch();
    await expect.poll(() => engineChildren(first.app).length, { timeout: 15000 }).toBe(1);
    const [orphan] = engineChildren(first.app);
    process.kill(first.app.process().pid, 'SIGKILL'); // the app dies without cleaning up
    await expect.poll(() => { try { process.kill(orphan, 0); return true; } catch { return false; } }).toBe(true); // engine survived
    const second = await launch({}, true, first.profileDir); // same profile: that is where the leftover is recorded
    await expect.poll(() => { try { process.kill(orphan, 0); return true; } catch { return false; } }, { timeout: 15000 }).toBe(false); // and was stopped
    await second.app.close();
    fs.rmSync(ROOT, { recursive: true, force: true });
  });
});

test.describe('saved cloud listings', () => {
  test('after a restart the account opens from the saved copy, even if the live listing cannot load', async () => {
    reset();
    const first = await launch();
    await first.page.locator('div.w-60').getByRole('button', { name: /e2e_cloud/ }).click();
    await expect(crow(first.page, 'file1.txt')).toBeVisible({ timeout: 15000 });
    await expect.poll(() => first.page.evaluate(() => !!localStorage.getItem('reclone_dir_cache_v1')), { timeout: 10000 }).toBe(true);
    await first.page.waitForTimeout(300);
    await first.app.close();

    // Second start with the same profile: the account's folder is now unreachable, so the live listing fails.
    fs.writeFileSync(CONF, `[e2e_cloud]\ntype = alias\nremote = ${ROOT}/missing\n`);
    const second = await launch({}, false, first.profileDir); // same profile as the first start
    // the app reopens where it was, and shows the saved listing instead of an empty screen or an error
    await expect(cloudPane(second.page).getByRole('button', { name: 'e2e_cloud', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(crow(second.page, 'file1.txt')).toBeVisible({ timeout: 5000 });
    await second.page.waitForTimeout(2500); // the quiet refresh has failed by now: the saved list must stay
    await expect(crow(second.page, 'file1.txt')).toBeVisible();
    await expect(second.page.getByText('טעינת התיקייה נכשלה')).toHaveCount(0);
    await second.app.close();
    fs.rmSync(ROOT, { recursive: true, force: true });
  });
});
