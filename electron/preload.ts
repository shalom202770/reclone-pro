import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { RemoteInfo, RcloneItem, TransferTask, AppSettings, LogEntry, RemoteStorageInfo, SyncFilters, SyncMode, SyncPreview } from '../src/types';
import type { Backend } from '../src/types/backend';

const api: Backend = {
  isMac: process.platform === 'darwin',
  isWindows: process.platform === 'win32',
  platform: process.platform,

  // Native File Upload Pickers & Helpers
  pickFilesForUpload: (): Promise<Array<{ path: string; name: string; size: number; isDir: boolean }>> => {
    return ipcRenderer.invoke('dialog:pick-files-for-upload');
  },
  pickFolderForUpload: (): Promise<{ path: string; name: string; size: number; isDir: boolean } | null> => {
    return ipcRenderer.invoke('dialog:pick-folder-for-upload');
  },
  getPathForFile: (file: File): string => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch {}
    return (file as any).path || '';
  },

  // Window Controls
  windowMinimize: () => {
    ipcRenderer.send('window-minimize');
  },
  windowMaximize: () => {
    ipcRenderer.send('window-maximize');
  },
  windowClose: () => {
    ipcRenderer.send('window-close');
  },
  windowControl: (action: 'minimize' | 'maximize' | 'close') => {
    ipcRenderer.send('window:control', action);
  },

  // Remotes & Files
  listRemotes: (): Promise<RemoteInfo[]> => {
    return ipcRenderer.invoke('rclone:list-remotes');
  },
  listItems: (remote: string, path: string, showHidden: boolean = false): Promise<RcloneItem[]> => {
    return ipcRenderer.invoke('rclone:list-items', { remote, path, showHidden });
  },
  getStorageUsage: (remote: string): Promise<RemoteStorageInfo> => {
    return ipcRenderer.invoke('rclone:get-storage-usage', remote);
  },
  getShareLink: (remote: string, filePath: string, isDir?: boolean): Promise<{ success: boolean; url?: string; error?: string }> => {
    return ipcRenderer.invoke('rclone:get-share-link', { remote, filePath, isDir });
  },
  createFolder: (remote: string, path: string, folderName: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:create-folder', { remote, path, folderName });
  },
  deleteItem: (remote: string, itemPath: string, isDir: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:delete-item', { remote, itemPath, isDir });
  },
  renameItem: (remote: string, oldPath: string, newPath: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:rename-item', { remote, oldPath, newPath });
  },

  // Accounts & Config
  createRemote: (name: string, type: string, params: Record<string, string>): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:create-remote', { name, type, params });
  },
  createUnionRemote: (name: string, upstreams: string[], policy?: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:create-union-remote', { name, upstreams, policy });
  },
  showNotification: (title: string, body: string): Promise<boolean> => {
    return ipcRenderer.invoke('app:show-notification', { title, body });
  },
  updateRemoteKey: (name: string, clientId: string, clientSecret: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:update-remote-key', { name, clientId, clientSecret });
  },
  checkGoogleClientId: (clientId: string): Promise<{ ok: boolean; reason?: 'format' | 'unknown' | 'network' }> => {
    return ipcRenderer.invoke('google:check-client-id', clientId);
  },
  setNativeTheme: (mode: 'dark' | 'light' | 'auto'): Promise<boolean> => {
    return ipcRenderer.invoke('theme:set', mode);
  },
  setFastEngine: (enabled: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('engine:set-enabled', enabled);
  },
  deleteRemote: (name: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:delete-remote', name);
  },
  readConfigContent: (): Promise<string> => {
    return ipcRenderer.invoke('rclone:read-config');
  },
  writeConfigContent: (content: string): Promise<boolean> => {
    return ipcRenderer.invoke('rclone:write-config', content);
  },
  installViaHomebrew: (): Promise<{ success: boolean; message: string }> => {
    return ipcRenderer.invoke('rclone:install-homebrew');
  },
  previewSync: (id: string, srcRemote: string, srcPath: string, dstRemote: string, dstPath: string, mode: SyncMode, checksum: boolean, filters?: SyncFilters): Promise<SyncPreview> =>
    ipcRenderer.invoke('sync:preview', { id, srcRemote, srcPath, dstRemote, dstPath, mode, checksum, filters }),
  cancelSyncPreview: (id: string): Promise<boolean> => ipcRenderer.invoke('sync:preview-cancel', id),
  searchStart: (id: string, remote: string, path: string, term: string): Promise<boolean> => ipcRenderer.invoke('search:start', { id, remote, path, term }),
  searchCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('search:cancel', id),
  onSearchBatch: (cb: (p: { id: string; items: RcloneItem[] }) => void) => {
    const handler = (_e: unknown, p: any) => cb(p);
    ipcRenderer.on('search:batch', handler);
    return () => { ipcRenderer.removeListener('search:batch', handler); };
  },
  onSearchDone: (cb: (p: { id: string; error?: string; cancelled?: boolean }) => void) => {
    const handler = (_e: unknown, p: any) => cb(p);
    ipcRenderer.on('search:done', handler);
    return () => { ipcRenderer.removeListener('search:done', handler); };
  },
  ffmpegStatus: (): Promise<{ found: boolean; path: string; version: string; own: boolean }> => ipcRenderer.invoke('ffmpeg:status'),
  installFfmpeg: (): Promise<{ success: boolean; message: string; path?: string }> => ipcRenderer.invoke('ffmpeg:install'),
  onFfmpegInstallProgress: (cb: (p: { stage: 'version' | 'download' | 'verify' | 'unpack' | 'done'; percent: number }) => void) => {
    const handler = (_e: unknown, p: any) => cb(p);
    ipcRenderer.on('ffmpeg:install-progress', handler);
    return () => { ipcRenderer.removeListener('ffmpeg:install-progress', handler); };
  },
  installRcloneDownload: (): Promise<{ success: boolean; message: string; path?: string }> => ipcRenderer.invoke('rclone:install-download'),
  onRcloneInstallProgress: (cb: (p: { stage: 'version' | 'download' | 'verify' | 'unpack' | 'done'; percent: number }) => void) => {
    const handler = (_e: unknown, p: any) => cb(p);
    ipcRenderer.on('rclone:install-progress', handler);
    return () => { ipcRenderer.removeListener('rclone:install-progress', handler); };
  },
  installForWindows: (): Promise<{ success: boolean; message: string; path?: string }> => {
    return ipcRenderer.invoke('rclone:install-windows');
  },
  checkForUpdates: (): Promise<{ success: boolean; currentVersion: string; error?: string }> => {
    return ipcRenderer.invoke('app:check-for-updates');
  },
  downloadUpdate: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('app:download-update');
  },
  installUpdate: (): void => ipcRenderer.send('app:install-update'),
  onUpdaterStatus: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('updater:status', handler);
    return () => {
      ipcRenderer.removeListener('updater:status', handler);
    };
  },

  // Transfers
  startTransfer: (task: TransferTask, settings: any): Promise<void> => {
    return ipcRenderer.invoke('rclone:start-transfer', { task, settings });
  },
  pauseTransfer: (taskId: string): Promise<void> => {
    return ipcRenderer.invoke('rclone:pause-transfer', taskId);
  },
  resumeTransfer: (taskId: string): Promise<void> => {
    return ipcRenderer.invoke('rclone:resume-transfer', taskId);
  },
  cancelTransfer: (taskId: string): Promise<void> => {
    return ipcRenderer.invoke('rclone:cancel-transfer', taskId);
  },

  // Settings & CLI
  getSettings: (): Promise<AppSettings> => {
    return ipcRenderer.invoke('rclone:get-settings');
  },
  detectRclone: (customPath?: string): Promise<{ detected: boolean; path: string; version: string; configPath: string }> => {
    return ipcRenderer.invoke('rclone:detect-path', customPath);
  },
  openPath: (filePath: string, remote?: string): Promise<void> => {
    return ipcRenderer.invoke('shell:open-path', { remote, filePath });
  },
  openExternal: (url: string): Promise<boolean> => {
    return ipcRenderer.invoke('shell:open-external', url);
  },
  getPreview: (remote: string, filePath: string, size?: number): Promise<{
    kind: 'image' | 'convert' | 'video' | 'audio' | 'pdf' | 'text' | 'none'; url?: string; text?: string; truncated?: boolean; tooBig?: boolean; unsupported?: boolean; error?: string;
  }> => ipcRenderer.invoke('preview:get', { remote, filePath, size }),
  getThumbnailUrl: (remote: string, filePath: string, fileId?: string): Promise<string | null> => {
    return ipcRenderer.invoke('rclone:get-thumbnail-url', { remote, filePath, fileId });
  },
  mediaConvert: (inputPath: string, outputPath: string, preset: 'mp4' | 'mp3' | 'web', remote?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('media:convert', { inputPath, outputPath, preset, remote });
  },
  archiveCompress: (sourcePath: string, outputPath: string, remote?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('archive:compress', { sourcePath, outputPath, remote });
  },
  archiveExtract: (archivePath: string, destDir: string, remote?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('archive:extract', { archivePath, destDir, remote });
  },

  imageConvert: (inputPath: string, targetFormat: 'jpeg' | 'png', remote?: string): Promise<{ success: boolean; outputPath?: string; error?: string }> => {
    return ipcRenderer.invoke('image:convert', { inputPath, targetFormat, remote });
  },

  // Advanced File Management
  getChecksum: (filePath: string, algorithm: 'md5' | 'sha256', remote?: string): Promise<{ success: boolean; hash?: string; algorithm?: string; error?: string }> => {
    return ipcRenderer.invoke('file:checksum', { filePath, algorithm, remote });
  },
  getFileMetadata: (filePath: string, remote?: string): Promise<{ success: boolean; metadata?: any; error?: string }> => {
    return ipcRenderer.invoke('file:metadata', { filePath, remote });
  },
  moveItems: (sourcePaths: string[], targetDir: string, remote?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('file:move-items', { sourcePaths, targetDir, remote });
  },
  findDuplicates: (dirPath: string, remote?: string): Promise<{ success: boolean; duplicates?: Array<{ hash: string; size: number; files: string[] }>; error?: string }> => {
    return ipcRenderer.invoke('file:find-duplicates', { dirPath, remote });
  },

  // Subscriptions
  onTransferProgress: (callback: (data: Partial<TransferTask> & { id: string }) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('rclone:transfer-progress', handler);
    return () => {
      ipcRenderer.removeListener('rclone:transfer-progress', handler);
    };
  },
  getLogBacklog: (): Promise<LogEntry[]> => {
    return ipcRenderer.invoke('rclone:get-log-backlog');
  },
  onLog: (callback: (data: LogEntry) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('rclone:log', handler);
    return () => {
      ipcRenderer.removeListener('rclone:log', handler);
    };
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
export type ElectronAPI = Backend;
