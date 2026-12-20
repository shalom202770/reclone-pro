import React, { useState } from 'react';
import { 
  HardDrive, 
  Cloud, 
  Layers, 
  Settings, 
  ChevronDown, 
  ChevronRight,
  ChevronLeft,
  Monitor,
  FileText,
  Download,
  Bell,
  Sparkles,
  Plus
} from 'lucide-react';
import type { RemoteInfo } from '../types';
import { useTranslation } from '../i18n/context';

interface SidebarProps {
  remotes: RemoteInfo[];
  activeRemote: string;
  activePath: string;
  onSelectLocation: (remote: string, path: string) => void;
  onOpenSettings: () => void;
  onOpenAccounts: () => void;
  onOpenUnionWizard?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  remotes,
  activeRemote,
  activePath,
  onSelectLocation,
  onOpenSettings,
  onOpenAccounts,
  onOpenUnionWizard,
}) => {
  const { t, isRtl } = useTranslation();
  const [favoritesExpanded, setFavoritesExpanded] = useState(true);
  const [cloudExpanded, setCloudExpanded] = useState(true);
  const [unionExpanded, setUnionExpanded] = useState(true);
  const [localExpanded, setLocalExpanded] = useState(true);

  const unionRemotes = remotes.filter((r) => r.isUnion || r.type === 'union');
  const cloudRemotes = remotes.filter((r) => !r.isLocal && !r.isUnion && r.type !== 'union');
  const isLocalDisk = activeRemote === 'Local Mac' || activeRemote === 'Local PC' || activeRemote === 'local' || !activeRemote;
  const isFavActive = (p: string) => isLocalDisk && (activePath === p || activePath.startsWith(p + '/'));
  const Chevron = isRtl ? ChevronLeft : ChevronRight;

  return (
    <aside className="w-52 h-full flex flex-col bg-zinc-950/70 backdrop-blur-xl border-l border-white/5 select-none shrink-0 text-xs font-sans z-20">
      {/* Header title */}
      <div className="h-9 px-3 flex items-center justify-between border-b border-white/5 text-[11px] font-semibold text-zinc-400">
        <span>{t('sidebar.locationsAndClouds', 'מקומות ועננים')}</span>
      </div>

      {/* Navigation Sections */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-3.5 scrollbar-none">
        {/* 1. Favorites */}
        <div>
          <button
            onClick={() => setFavoritesExpanded(!favoritesExpanded)}
            className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            <span>{t('sidebar.favorites', 'מועדפים')}</span>
            {favoritesExpanded ? <ChevronDown className="w-3 h-3 text-zinc-500" /> : <Chevron className="w-3 h-3 text-zinc-500" />}
          </button>
          
          {favoritesExpanded && (
            <div className="mt-1 space-y-0.5">
              <button
                onClick={() => onSelectLocation('Local Mac', 'Desktop')}
                className={`w-full flex items-center space-x-2 space-x-reverse px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                  isFavActive('Desktop')
                    ? 'bg-mac-accent/20 text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.04]'
                }`}
              >
                <Monitor className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate">Desktop</span>
              </button>
              <button
                onClick={() => onSelectLocation('Local Mac', 'Documents')}
                className={`w-full flex items-center space-x-2 space-x-reverse px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                  isFavActive('Documents')
                    ? 'bg-mac-accent/20 text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.04]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate">Documents</span>
              </button>
              <button
                onClick={() => onSelectLocation('Local Mac', 'Downloads')}
                className={`w-full flex items-center space-x-2 space-x-reverse px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                  isFavActive('Downloads')
                    ? 'bg-mac-accent/20 text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.04]'
                }`}
              >
                <Download className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="truncate">Downloads</span>
              </button>
            </div>
          )}
        </div>
        {/* 2. Cloud Accounts */}
        <div>
          <button
            onClick={() => setCloudExpanded(!cloudExpanded)}
            className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            <span>{t('sidebar.cloudAccounts', 'חשבונות ענן')}</span>
            {cloudExpanded ? <ChevronDown className="w-3 h-3 text-zinc-500" /> : <Chevron className="w-3 h-3 text-zinc-500" />}
          </button>
          
          {cloudExpanded && (
            <div className="mt-1 space-y-0.5">
              {cloudRemotes.length === 0 ? (
                <button
                  onClick={onOpenAccounts}
                  className="w-full text-start px-2.5 py-1 text-[11px] text-zinc-500 hover:text-mac-accent transition-colors italic cursor-pointer"
                >
                  + {t('sidebar.connectAccount', 'חבר חשבון ענן...')}
                </button>
              ) : (
                cloudRemotes.map((r) => {
                  const isActive = activeRemote === r.name;
                  return (
                    <button
                      key={r.name}
                      onClick={() => onSelectLocation(r.name, '')}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-mac-accent/20 text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center space-x-2 space-x-reverse truncate">
                        <Cloud className={`w-3.5 h-3.5 ${isActive ? 'text-mac-accent' : 'text-blue-400'} shrink-0`} />
                        <span className="truncate">{r.name}</span>
                      </div>
                      <span className="text-[10px] text-zinc-500 uppercase font-mono">{r.type}</span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* 3. Union Remotes */}
        <div>
          <button
            onClick={() => setUnionExpanded(!unionExpanded)}
            className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            <span>{t('sidebar.unionRemotes', 'שרתים מאוחדים (Union)')}</span>
            {unionExpanded ? <ChevronDown className="w-3 h-3 text-zinc-500" /> : <Chevron className="w-3 h-3 text-zinc-500" />}
          </button>
          
          {unionExpanded && (
            <div className="mt-1 space-y-0.5">
              {unionRemotes.length === 0 ? (
                <button
                  onClick={onOpenUnionWizard || onOpenAccounts}
                  className="w-full text-start px-2.5 py-1 text-[11px] text-zinc-500 hover:text-purple-400 transition-colors italic cursor-pointer"
                >
                  + {t('sidebar.createUnion', 'צור כרך ענן מאוחד...')}
                </button>
              ) : (
                unionRemotes.map((r) => {
                  const isActive = activeRemote === r.name;
                  return (
                    <button
                      key={r.name}
                      onClick={() => onSelectLocation(r.name, '')}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-purple-500/20 text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center space-x-2 space-x-reverse truncate">
                        <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                        <span className="truncate">{r.name}</span>
                      </div>
                      <span className="text-[10px] text-purple-400/80 font-mono">Union</span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* 4. Local Disk */}
        <div>
          <button
            onClick={() => setLocalExpanded(!localExpanded)}
            className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            <span>{t('sidebar.localDisk', 'דיסק מקומי')}</span>
            {localExpanded ? <ChevronDown className="w-3 h-3 text-zinc-500" /> : <Chevron className="w-3 h-3 text-zinc-500" />}
          </button>
          
          {localExpanded && (
            <div className="mt-1 space-y-0.5">
              <button
                onClick={() => onSelectLocation('Local Mac', '')}
                className={`w-full flex items-center space-x-2 space-x-reverse px-2.5 py-1.5 rounded-md text-[12px] transition-colors cursor-pointer ${
                  isLocalDisk && !activePath
                    ? 'bg-mac-accent/20 text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.04]'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5 text-mac-cyan shrink-0" />
                <span className="truncate">{isRtl ? 'דיסק מקומי Mac/PC' : 'Local Disk'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Footer Settings & Alerts */}
      <div className="p-2 border-t border-white/5 space-y-0.5">
        <button
          onClick={onOpenSettings}
          className="w-full flex items-center space-x-2 space-x-reverse px-2.5 py-1.5 rounded-md text-[12px] text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5 text-zinc-400" />
          <span>{t('titlebar.settings', 'הגדרות')}</span>
        </button>
      </div>
    </aside>
  );
};
