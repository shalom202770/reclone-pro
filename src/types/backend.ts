import type { AppSettings, LogEntry, RcloneItem, RemoteInfo, RemoteStorageInfo, SyncFilters, SyncMode, SyncPreview, TransferTask } from './index';

/**
 * Everything the user interface may ask the "engine" side of the app to do (Rclone, files, windows, updates).
 * This file is neutral on purpose: it does not import from `electron/`.
 *  - The Electron edition implements it in `electron/preload.ts`.
 *  - A Rust + Tauri edition can implement the same interface behind `src/ui/lib/backend.ts`.
 * The UI only talks to it through `backend` (`src/ui/lib/backend.ts`), never through `window.electronAPI`.
 * Functions named `on…` subscribe to events and return a function that unsubscribes.
 */
export interface Backend {
  isMac: boolean;
  isWindows: boolean;
  platform: string;
  pickFilesForUpload: () => Promise<Array<{ path: string; name: string; size: number; isDir: boolean; }>>;
  pickFolderForUpload: () => Promise<{ path: string; name: string; size: number; isDir: boolean; } | null>;
  getPathForFile: (file: File) => string;
  windowMinimize: () => void;
  windowMaximize: () => void;
  windowClose: () => void;
  windowControl: (action: "minimize" | "maximize" | "close") => void;
  listRemotes: () => Promise<RemoteInfo[]>;
  listItems: (remote: string, path: string, showHidden?: boolean) => Promise<RcloneItem[]>;
  getStorageUsage: (remote: string) => Promise<RemoteStorageInfo>;
  getShareLink: (remote: string, filePath: string, isDir?: boolean) => Promise<{ success: boolean; url?: string; error?: string; }>;
  createFolder: (remote: string, path: string, folderName: string) => Promise<boolean>;
  deleteItem: (remote: string, itemPath: string, isDir: boolean) => Promise<boolean>;
  renameItem: (remote: string, oldPath: string, newPath: string) => Promise<boolean>;
  createRemote: (name: string, type: string, params: Record<string, string>) => Promise<boolean>;
  createUnionRemote: (name: string, upstreams: string[], policy?: string) => Promise<boolean>;
  showNotification: (title: string, body: string) => Promise<boolean>;
  updateRemoteKey: (name: string, clientId: string, clientSecret: string) => Promise<boolean>;
  checkGoogleClientId: (clientId: string) => Promise<{ ok: boolean; reason?: "format" | "unknown" | "network"; }>;
  setNativeTheme: (mode: "dark" | "light" | "auto") => Promise<boolean>;
  setFastEngine: (enabled: boolean) => Promise<boolean>;
  deleteRemote: (name: string) => Promise<boolean>;
  readConfigContent: () => Promise<string>;
  writeConfigContent: (content: string) => Promise<boolean>;
  installViaHomebrew: () => Promise<{ success: boolean; message: string; }>;
  previewSync: (id: string, srcRemote: string, srcPath: string, dstRemote: string, dstPath: string, mode: SyncMode, checksum: boolean, filters?: SyncFilters) => Promise<SyncPreview>;
  cancelSyncPreview: (id: string) => Promise<boolean>;
  searchStart: (id: string, remote: string, path: string, term: string) => Promise<boolean>;
  searchCancel: (id: string) => Promise<boolean>;
  onSearchBatch: (cb: (p: { id: string; items: RcloneItem[]; }) => void) => () => void;
  onSearchDone: (cb: (p: { id: string; error?: string; cancelled?: boolean; }) => void) => () => void;
  ffmpegStatus: () => Promise<{ found: boolean; path: string; version: string; own: boolean; }>;
  installFfmpeg: () => Promise<{ success: boolean; message: string; path?: string; }>;
  onFfmpegInstallProgress: (cb: (p: { stage: "version" | "download" | "verify" | "unpack" | "done"; percent: number; }) => void) => () => void;
  installRcloneDownload: () => Promise<{ success: boolean; message: string; path?: string; }>;
  onRcloneInstallProgress: (cb: (p: { stage: "version" | "download" | "verify" | "unpack" | "done"; percent: number; }) => void) => () => void;
  installForWindows: () => Promise<{ success: boolean; message: string; path?: string; }>;
  checkForUpdates: () => Promise<{ success: boolean; currentVersion: string; error?: string; }>;
  downloadUpdate: () => Promise<{ success: boolean; error?: string; }>;
  installUpdate: () => void;
  onUpdaterStatus: (callback: (data: any) => void) => () => void;
  startTransfer: (task: TransferTask, settings: any) => Promise<void>;
  pauseTransfer: (taskId: string) => Promise<void>;
  resumeTransfer: (taskId: string) => Promise<void>;
  cancelTransfer: (taskId: string) => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  detectRclone: (customPath?: string) => Promise<{ detected: boolean; path: string; version: string; configPath: string; }>;
  openPath: (filePath: string, remote?: string) => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
  getPreview: (remote: string, filePath: string, size?: number) => Promise<{ kind: "image" | "convert" | "video" | "audio" | "pdf" | "text" | "none"; url?: string; text?: string; truncated?: boolean; tooBig?: boolean; unsupported?: boolean; error?: string; }>;
  getThumbnailUrl: (remote: string, filePath: string, fileId?: string) => Promise<string | null>;
  mediaConvert: (inputPath: string, outputPath: string, preset: "mp4" | "mp3" | "web", remote?: string) => Promise<{ success: boolean; error?: string; }>;
  archiveCompress: (sourcePath: string, outputPath: string, remote?: string) => Promise<{ success: boolean; error?: string; }>;
  archiveExtract: (archivePath: string, destDir: string, remote?: string) => Promise<{ success: boolean; error?: string; }>;
  imageConvert: (inputPath: string, targetFormat: "jpeg" | "png", remote?: string) => Promise<{ success: boolean; outputPath?: string; error?: string; }>;
  getChecksum: (filePath: string, algorithm: "md5" | "sha256", remote?: string) => Promise<{ success: boolean; hash?: string; algorithm?: string; error?: string; }>;
  getFileMetadata: (filePath: string, remote?: string) => Promise<{ success: boolean; metadata?: any; error?: string; }>;
  moveItems: (sourcePaths: string[], targetDir: string, remote?: string) => Promise<{ success: boolean; error?: string; }>;
  findDuplicates: (dirPath: string, remote?: string) => Promise<{ success: boolean; duplicates?: Array<{ hash: string; size: number; files: string[]; }>; error?: string; }>;
  onTransferProgress: (callback: (data: Partial<TransferTask> & { id: string; }) => void) => () => void;
  getLogBacklog: () => Promise<LogEntry[]>;
  onLog: (callback: (data: LogEntry) => void) => () => void;
}
