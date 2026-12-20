import React from 'react';
import { displayExt } from '../lib/paths';

/**
 * File and folder glyphs drawn for this app (not a stock icon set):
 *  - a folder is a flat two-tone folder in the chosen folder colour;
 *  - a file is a page with a folded corner and a coloured label with its extension (MP4, PDF, ZIP...).
 *    The colour tells the kind at a glance; at bigger sizes the label reads as text.
 */
type Kind = 'video' | 'audio' | 'image' | 'pdf' | 'sheet' | 'slides' | 'doc' | 'archive' | 'code' | 'other';

const EXT: Record<Kind, string[]> = {
  video: ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm', 'wmv', 'mts', 'mpg', 'mpeg'],
  audio: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'aiff', 'aif', 'wma', 'opus'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico', 'heic', 'heif', 'tif', 'tiff', 'raw', 'cr2', 'cr3', 'arw', 'dng', 'psd', 'ai'],
  pdf: ['pdf'],
  sheet: ['xls', 'xlsx', 'csv', 'numbers', 'ods', 'tsv'],
  slides: ['ppt', 'pptx', 'key', 'odp'],
  doc: ['doc', 'docx', 'pages', 'txt', 'md', 'rtf', 'odt'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'dmg', 'iso'],
  code: ['js', 'jsx', 'ts', 'tsx', 'json', 'py', 'go', 'rs', 'html', 'css', 'sh', 'yaml', 'yml', 'xml', 'java', 'c', 'cpp', 'h', 'swift', 'php', 'rb', 'sql'],
  other: [],
};
const KIND_OF = new Map<string, Kind>();
(Object.keys(EXT) as Kind[]).forEach((k) => EXT[k].forEach((e) => KIND_OF.set(e, k)));

export const kindOfFile = (name: string): { kind: Kind; ext: string } => {
  const ext = displayExt(name).toLowerCase();
  return { kind: KIND_OF.get(ext) ?? 'other', ext };
};

const Box = ({ size, children }: { size: number; children: React.ReactNode }) => (
  <span className="inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>{children}</span>
);

export const FolderGlyph = ({ size = 16 }: { size?: number }) => (
  <Box size={size}>
    <svg width={size} height={(size * 26) / 32} viewBox="0 0 32 26" className="rc-folder-icon" aria-hidden>
      {/* back panel with the tab */}
      <path d="M2 5a3 3 0 0 1 3-3h6.2a3 3 0 0 1 2.1.9l1.6 1.6a3 3 0 0 0 2.1.9H27a3 3 0 0 1 3 3V21a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z" fill="currentColor" fillOpacity="0.5" />
      {/* front panel */}
      <path d="M2 10.5a3 3 0 0 1 3-3h22a3 3 0 0 1 3 3V21a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z" fill="currentColor" fillOpacity="0.95" />
      <path d="M2.8 9.6a2.4 2.4 0 0 1 2.2-1.6h22a2.4 2.4 0 0 1 2.2 1.6" fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="1" />
    </svg>
  </Box>
);

export const FileGlyph = ({ name, size = 16 }: { name: string; size?: number }) => {
  const { kind, ext } = kindOfFile(name);
  const label = ext.length > 4 ? ext.slice(0, 4) : ext;
  const showText = size >= 40 && label.length > 0;
  return (
    <Box size={size}>
      <svg width={(size * 32) / 40} height={size} viewBox="0 0 32 40" aria-hidden>
        <path d="M5 1.5h14.5L30.5 12.5V36a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 36V4A2.5 2.5 0 0 1 5 1.5Z" fill="rgb(var(--c-ink) / 0.07)" stroke="rgb(var(--c-ink) / 0.38)" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M19.5 1.5V10a2.5 2.5 0 0 0 2.5 2.5h8.5" fill="rgb(var(--c-ink) / 0.16)" stroke="rgb(var(--c-ink) / 0.38)" strokeWidth="1.5" strokeLinejoin="round" />
        {kind === 'archive' && (
          <g>
            {/* zipper: teeth down the middle of the page and a pull tab above the label */}
            {[4, 8, 12, 16].map((y) => (
              <React.Fragment key={y}>
                <rect x="13.2" y={y} width="2.6" height="2" rx="0.5" fill="rgb(var(--c-ink) / 0.55)" />
                <rect x="16.2" y={y + 2} width="2.6" height="2" rx="0.5" fill="rgb(var(--c-ink) / 0.55)" />
              </React.Fragment>
            ))}
            <rect x="12.6" y="18.2" width="6.8" height="4.4" rx="1.4" fill="rgb(var(--c-ink) / 0.75)" />
          </g>
        )}
        <rect x="2.5" y="22" width="27" height="12.5" rx="2" fill={`rgb(var(--cat-${kind}))`} />
        {showText && (
          <text x="16" y="31.2" textAnchor="middle" fontSize={label.length > 3 ? 7.4 : 8.4} fontWeight="700" fill="#fff" fontFamily="-apple-system, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif" letterSpacing="0.3">
            {label.toUpperCase()}
          </text>
        )}
      </svg>
    </Box>
  );
};

export const FileIcon = ({ name, isDir, size = 16 }: { name: string; isDir: boolean; size?: number }) =>
  isDir ? <FolderGlyph size={size} /> : <FileGlyph name={name} size={size} />;
export default FileIcon;
