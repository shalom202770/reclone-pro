/**
 * Cleans a public share link the way file managers like Air Explorer do, without ever breaking it.
 *
 * Rules:
 *  - Only Google hosts are touched, and only Google's tracking parameter `usp` (?usp=sharing, drive_link, drivesdk...) is removed.
 *  - Google Drive folder and file links are turned into their short canonical form:
 *      .../drive/folders/<ID>[?usp=...]  ->  https://drive.google.com/drive/folders/<ID>
 *      .../file/d/<ID>/view|edit[?usp=...] ->  https://drive.google.com/file/d/<ID>/view
 *    A `resourcekey` (older shared items need it to open) is kept.
 *  - rclone returns Google links as drive.google.com/open?id=<ID>. When the caller knows whether the item is a folder or a file
 *    (`isDir`), that is turned into the same canonical form. Without that knowledge it is kept as it is (still works).
 *  - Everything else (Dropbox rlkey, signed S3 links, OneDrive...) is returned untouched, because their parameters are part of the address.
 */
const GOOGLE_HOST = /(^|\.)google\.com$/i;

export function cleanShareUrl(rawUrl: string, isDir?: boolean): string {
  const raw = String(rawUrl || '').trim();
  let url: URL;
  try { url = new URL(raw); } catch { return raw; }
  if (!/^https?:$/.test(url.protocol) || !GOOGLE_HOST.test(url.hostname)) return raw;

  url.searchParams.delete('usp');

  if (url.hostname.toLowerCase() === 'drive.google.com') {
    const resourcekey = url.searchParams.get('resourcekey');
    const keep = resourcekey ? `?resourcekey=${encodeURIComponent(resourcekey)}` : '';

    const folder = url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)\/?$/);
    if (folder) return `https://drive.google.com/drive/folders/${folder[1]}${keep}`;

    const file = url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)(?:\/(?:view|edit|preview))?\/?$/);
    if (file) return `https://drive.google.com/file/d/${file[1]}/view${keep}`;

    // the form rclone prints: /open?id=<ID> (nothing else in the query except the tracking and resourcekey)
    const id = url.pathname === '/open' ? url.searchParams.get('id') : null;
    const onlyId = [...url.searchParams.keys()].every((k) => k === 'id' || k === 'resourcekey');
    if (id && /^[A-Za-z0-9_-]+$/.test(id) && onlyId && typeof isDir === 'boolean') {
      return isDir ? `https://drive.google.com/drive/folders/${id}${keep}` : `https://drive.google.com/file/d/${id}/view${keep}`;
    }
  }

  // other Google links (open?id=..., docs.google.com/...): only the tracking parameter is gone
  return url.toString();
}
