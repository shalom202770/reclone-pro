import type { Backend } from './backend';

declare global {
  interface Window {
    /** Set by the Electron preload only. The UI never reads it directly: it uses `backend` from `src/ui/lib/backend.ts`. */
    electronAPI?: Backend;
  }
}

export {};
