import { test, expect } from '@playwright/test';
import { buildBwLimit } from '../electron/bwlimit';

test.describe('buildBwLimit', () => {
  test('no limits at all: nothing to pass to rclone', () => {
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0' })).toBe('');
  });
  test('plain limits keep the old upload:download form', () => {
    expect(buildBwLimit({ bwlimitDownload: '5M', bwlimitUpload: '1M' })).toBe('1M:5M');
    expect(buildBwLimit({ bwlimitDownload: '5M', bwlimitUpload: '0' })).toBe('off:5M');
  });
  test('daily window: limited inside, normal outside', () => {
    const w = { enabled: true, from: '08:00', to: '18:00', limit: '2M' };
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: w })).toBe('08:00,2M 18:00,off');
    expect(buildBwLimit({ bwlimitDownload: '10M', bwlimitUpload: '0', bwSchedule: w })).toBe('08:00,2M 18:00,off:10M');
  });
  test('window across midnight is sorted, rclone wraps it around', () => {
    const w = { enabled: true, from: '22:00', to: '06:00', limit: '500k' };
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: w })).toBe('06:00,off 22:00,500k');
  });
  test('disabled or invalid window is ignored', () => {
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: { enabled: false, from: '08:00', to: '18:00', limit: '2M' } })).toBe('');
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: { enabled: true, from: '8:00', to: '18:00', limit: '2M' } })).toBe('');
    expect(buildBwLimit({ bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: { enabled: true, from: '08:00', to: '08:00', limit: '2M' } })).toBe('');
  });
});
