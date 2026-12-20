import { test, expect } from '@playwright/test';
import { cleanShareUrl } from '../electron/shareLink';

// Pure function tests: no app needed.
test.describe('cleanShareUrl', () => {
  const ID = '1M5IF-QGrst5PymZb9anolabnJ2Lqvs_3';

  test('Drive folder: tracking removed, canonical form', () => {
    expect(cleanShareUrl(`https://drive.google.com/drive/folders/${ID}?usp=sharing`)).toBe(`https://drive.google.com/drive/folders/${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/drive/folders/${ID}?usp=drive_link`)).toBe(`https://drive.google.com/drive/folders/${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/drive/u/0/folders/${ID}?usp=drivesdk`)).toBe(`https://drive.google.com/drive/folders/${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/drive/folders/${ID}`)).toBe(`https://drive.google.com/drive/folders/${ID}`);
  });

  test('Drive file: canonical /view', () => {
    expect(cleanShareUrl(`https://drive.google.com/file/d/${ID}/view?usp=sharing`)).toBe(`https://drive.google.com/file/d/${ID}/view`);
    expect(cleanShareUrl(`https://drive.google.com/file/d/${ID}/view?usp=drive_link`)).toBe(`https://drive.google.com/file/d/${ID}/view`);
    expect(cleanShareUrl(`https://drive.google.com/file/d/${ID}/edit?usp=drivesdk`)).toBe(`https://drive.google.com/file/d/${ID}/view`);
    expect(cleanShareUrl(`https://drive.google.com/file/d/${ID}`)).toBe(`https://drive.google.com/file/d/${ID}/view`);
  });

  test('resourcekey is kept (older shared items need it)', () => {
    expect(cleanShareUrl(`https://drive.google.com/drive/folders/${ID}?usp=sharing&resourcekey=0-abcDEF`)).toBe(`https://drive.google.com/drive/folders/${ID}?resourcekey=0-abcDEF`);
    expect(cleanShareUrl(`https://drive.google.com/file/d/${ID}/view?resourcekey=0-abcDEF&usp=sharing`)).toBe(`https://drive.google.com/file/d/${ID}/view?resourcekey=0-abcDEF`);
  });

  test('open?id=... (what rclone prints): kept when the type is unknown, canonical when it is known', () => {
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}`)).toBe(`https://drive.google.com/open?id=${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}&usp=drive_fs`)).toBe(`https://drive.google.com/open?id=${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}`, true)).toBe(`https://drive.google.com/drive/folders/${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}&usp=drive_fs`, true)).toBe(`https://drive.google.com/drive/folders/${ID}`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}`, false)).toBe(`https://drive.google.com/file/d/${ID}/view`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}&resourcekey=0-k`, false)).toBe(`https://drive.google.com/file/d/${ID}/view?resourcekey=0-k`);
  });

  test('links with other parameters are never rewritten', () => {
    expect(cleanShareUrl(`https://drive.google.com/uc?id=${ID}&export=download`, false)).toBe(`https://drive.google.com/uc?id=${ID}&export=download`);
    expect(cleanShareUrl(`https://drive.google.com/open?id=${ID}&authuser=1`, true)).toBe(`https://drive.google.com/open?id=${ID}&authuser=1`);
    expect(cleanShareUrl('https://drive.google.com/open?id=has space', true)).toBe('https://drive.google.com/open?id=has+space');
  });

  test('Google Docs links lose only usp', () => {
    expect(cleanShareUrl(`https://docs.google.com/document/d/${ID}/edit?usp=sharing`)).toBe(`https://docs.google.com/document/d/${ID}/edit`);
    expect(cleanShareUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0&usp=sharing`)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0`);
  });

  test('other providers are returned exactly as they are', () => {
    const dropbox = 'https://www.dropbox.com/scl/fo/abc123/xyz?rlkey=k3yK3Y&dl=0';
    const s3 = 'https://bucket.s3.amazonaws.com/file.zip?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef&usp=keepme';
    const onedrive = 'https://1drv.ms/f/s!AbCdEf?e=Zzz';
    expect(cleanShareUrl(dropbox)).toBe(dropbox);
    expect(cleanShareUrl(s3)).toBe(s3); // `usp` is only Google's: a signed S3 link must stay byte for byte
    expect(cleanShareUrl(onedrive)).toBe(onedrive);
  });

  test('look-alike hosts are not treated as Google', () => {
    const fake = `https://drive.google.com.evil.example/drive/folders/${ID}?usp=sharing`;
    expect(cleanShareUrl(fake)).toBe(fake);
  });

  test('not a URL: returned as is', () => {
    expect(cleanShareUrl('  not a url  ')).toBe('not a url');
    expect(cleanShareUrl('')).toBe('');
  });
});
