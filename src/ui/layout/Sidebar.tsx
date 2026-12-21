import React, { useEffect, useRef, useState } from 'react';
import { Cloud, FileText, Folder, Film, HardDrive, Image as ImageIcon, Layers, Monitor, Download, Plus, Settings, Terminal, Workflow } from 'lucide-react';
import type { RemoteInfo, RemoteStorageInfo } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { isLocalRemote } from '../lib/paths';
import { removeFavorite, resetFavorites, useFavorites, addFavorite, type Favorite } from '../lib/favorites';
import { ContextMenu, type MenuItem } from '../components/ContextMenu';
import { DRAG_MIME, type DragPayload } from '../components/FileBrowser';
import { backend } from '../lib/backend';

interface SidebarProps {
  remotes: RemoteInfo[];
  activeRemote: string;
  activePath: string;
  /** bumps when something changed (a transfer finished): free space is read again */
  refreshToken: number;
  onSelect: (remote: string, path: string) => void;
  onOpenSettings: () => void;
  onOpenUnion: () => void;
  onToggleLogs: () => void;
  logsOpen: boolean;
  onOpenRules: () => void;
}

const Title = ({ children }: { children: React.ReactNode }) => (
  <div className="px-4 pb-1.5 pt-4 text-[10.5px] font-semibold tracking-wide text-zinc-500">{children}</div>
);

const Item = ({ icon, label, active, onClick, children }: {
  icon: React.ReactNode; label: string; active?: boolean; onClick: () => void; children?: React.ReactNode;
}) => (
  <button
    onClick={onClick}
    aria-current={active ? 'true' : undefined}
    className={`mx-2 flex w-[calc(100%-1rem)] flex-col rounded-md px-2.5 py-1.5 text-start transition-colors ${
      active ? 'bg-sky-500/15 text-white' : 'text-zinc-300 hover:bg-white/[0.05]'
    }`}
  >
    <span className="flex items-center gap-2.5 text-[13px]">
      <span className={active ? 'text-sky-400' : 'text-zinc-400'}>{icon}</span>
      <span className="truncate">{label}</span>
    </span>
    {children}
  </button>
);

/** Thin usage bar + "X free" under an account. Nothing is drawn while the size is unknown. */
const Space = ({ info }: { info?: RemoteStorageInfo }) => {
  const { t } = useTranslation();
  if (!info || info.total <= 0) return null;
  const pct = Math.min(100, Math.round((info.used / info.total) * 100));
  return (
    <span className="mt-1.5 block ps-[26px]">
      <span className="block h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
        <span className={`block h-full rounded-full ${pct > 90 ? 'bg-red-400/80' : 'bg-sky-400/70'}`} style={{ width: `${pct}%` }} />
      </span>
      <span dir="ltr" className="mt-0.5 block text-start text-[10.5px] text-zinc-500">{t('uiSidebar.free', { size: formatBytes(info.free, 1) })}</span>
    </span>
  );
};

export const Sidebar = ({ remotes, activeRemote, activePath, refreshToken, onSelect, onOpenSettings, onOpenUnion, onToggleLogs, logsOpen, onOpenRules }: SidebarProps) => {
  const { t } = useTranslation();
  const [space, setSpace] = useState<Record<string, RemoteStorageInfo>>(() => {
    try { return JSON.parse(localStorage.getItem('reclone_space_cache') || '{}'); } catch { return {}; }
  });
  const asked = useRef(0);

  // Read free space one account at a time, a few seconds after start, so it never competes with the folder the user is opening.
  // The last known values are shown immediately from the cache.
  useEffect(() => {
    const api = backend;
    if (!api || remotes.length === 0) return;
    const run = ++asked.current;
    const queue = [...remotes.map((r) => r.name)];
    const timer = setTimeout(async () => {
      while (queue.length && run === asked.current) {
        const name = queue.shift()!;
        try {
          const info = await api.getStorageUsage(name);
          if (run !== asked.current) return;
          if (info.total > 0) {
            setSpace((prev) => {
              const next = { ...prev, [name]: info };
              try { localStorage.setItem('reclone_space_cache', JSON.stringify(next)); } catch { /* ignore */ }
              window.dispatchEvent(new Event('reclone-space')); // the pane footers show the same value
              return next;
            });
          }
        } catch { /* some remotes do not report space */ }
      }
    }, 4000);
    return () => clearTimeout(timer);
  }, [remotes, refreshToken]);

  const local = remotes.filter((r) => r.isLocal || isLocalRemote(r.name));
  const union = remotes.filter((r) => !local.includes(r) && (r.isUnion || r.type === 'union'));
  const cloud = remotes.filter((r) => !local.includes(r) && !union.includes(r));

  const favorites = useFavorites();
  const [favMenu, setFavMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [favDrop, setFavDrop] = useState(false);
  const favActive = (f: Favorite) => activeRemote === f.remote && (activePath === f.path || (isLocalRemote(f.remote) && activePath.endsWith('/' + f.path)));
  const anyFavActive = favorites.some(favActive);
  const FAV_ICON = { desktop: Monitor, documents: FileText, downloads: Download, movies: Film, pictures: ImageIcon } as const;

  const dropOnFavorites = (e: React.DragEvent) => {
    e.preventDefault(); setFavDrop(false);
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (!raw) return;
    try {
      const p = JSON.parse(raw) as DragPayload;
      for (const it of p.items) if (it.IsDir) addFavorite(p.remote, it.Path, it.Name);
    } catch { /* not ours */ }
  };
  const openFavMenu = (e: React.MouseEvent, f: Favorite) => {
    e.preventDefault();
    setFavMenu({ x: e.clientX, y: e.clientY, items: [
      { key: 'rm', label: t('uiSidebar.removeFavorite'), onSelect: () => removeFavorite(f.id) },
      'separator',
      { key: 'reset', label: t('uiSidebar.resetFavorites'), onSelect: resetFavorites },
    ] });
  };

  const remoteItem = (r: RemoteInfo, icon: React.ReactNode) => (
    <Item key={r.name} icon={icon} label={isLocalRemote(r.name) ? t('uiSidebar.local') : r.name} active={activeRemote === r.name && !anyFavActive} onClick={() => onSelect(r.name, '')}>
      <Space info={space[r.name]} />
    </Item>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        <div
          data-testid="favorites"
          onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setFavDrop(true); } }}
          onDragLeave={() => setFavDrop(false)}
          onDrop={dropOnFavorites}
          className={`pb-1 transition-colors ${favDrop ? 'bg-sky-500/10' : ''}`}
        >
          <Title>{t('uiSidebar.favorites')}</Title>
          {favorites.map((f) => {
            const Ico = f.key ? FAV_ICON[f.key] : Folder;
            return (
              <div key={f.id} onContextMenu={(e) => openFavMenu(e, f)}>
                <Item icon={<Ico size={15} strokeWidth={1.5} />} label={f.key ? t(`uiSidebar.${f.key}`) : f.label || f.path} active={favActive(f)} onClick={() => onSelect(f.remote, f.path)} />
              </div>
            );
          })}
          {favorites.length === 0 && <div className="px-4 py-2 text-[11.5px] text-zinc-600">{t('uiSidebar.favoritesEmpty')}</div>}
        </div>

        {cloud.length > 0 && (
          <>
            <Title>{t('uiSidebar.clouds')}</Title>
            {cloud.map((r) => remoteItem(r, <Cloud size={15} strokeWidth={1.5} />))}
          </>
        )}
        <div className="flex items-center">
          <Title>{t('uiSidebar.union')}</Title>
          <button onClick={onOpenUnion} title={t('uiTools.newUnion')} aria-label={t('uiTools.newUnion')} className="mt-3 rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/[0.07] hover:text-sky-300"><Plus size={14} strokeWidth={1.5} /></button>
        </div>
        {union.map((r) => remoteItem(r, <Layers size={15} strokeWidth={1.5} />))}
        {local.length > 0 && (
          <>
            <Title>{t('uiSidebar.local')}</Title>
            {local.map((r) => remoteItem(r, <HardDrive size={15} strokeWidth={1.5} />))}
          </>
        )}
      </div>
      {favMenu && <ContextMenu x={favMenu.x} y={favMenu.y} items={favMenu.items} onClose={() => setFavMenu(null)} />}
      <div className="space-y-0.5 border-t border-white/[0.08] p-2">
        <button
          onClick={onOpenRules}
          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Workflow size={15} strokeWidth={1.5} className="text-zinc-400" /> {t('rules.title')}
        </button>
        <button
          onClick={onToggleLogs}
          aria-pressed={logsOpen}
          className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors hover:bg-white/[0.06] hover:text-white ${logsOpen ? 'bg-white/[0.07] text-white' : 'text-zinc-300'}`}
        >
          <Terminal size={15} strokeWidth={1.5} className={logsOpen ? 'text-sky-400' : 'text-zinc-400'} /> {t('uiTools.logsOpen')}
        </button>
        <button
          onClick={onOpenSettings}
          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Settings size={15} strokeWidth={1.5} className="text-zinc-400" /> {t('uiSettings.title')}
        </button>
      </div>
    </div>
  );
};
export default Sidebar;
