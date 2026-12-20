import React from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

export interface TabInfo { id: number; label: string; title: string; active: boolean }

/** The tab strip above one pane. Each tab is its own folder with its own Back/Forward history. */
export const PaneTabs = ({ tabs, onSelect, onClose, onAdd }: {
  tabs: TabInfo[]; onSelect: (index: number) => void; onClose: (index: number) => void; onAdd: () => void;
}) => {
  const { t } = useTranslation();
  const canClose = tabs.length > 1;
  return (
    <div className="flex h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-white/[0.08] rc-bg-chrome px-1.5 pt-1" role="tablist" aria-label={t('tabs.label')}>
      {tabs.map((tab, i) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.active}
          title={tab.title}
          onClick={() => onSelect(i)}
          onAuxClick={(e) => { if (e.button === 1 && canClose) { e.preventDefault(); onClose(i); } }}
          className={`group flex h-7 min-w-[84px] max-w-[190px] cursor-default items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-[12.5px] transition-colors ${
            tab.active ? 'border-white/[0.1] rc-bg-main text-white' : 'border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
          }`}
        >
          <span dir="auto" className="min-w-0 flex-1 truncate">{tab.label}</span>
          {canClose && (
            <button
              aria-label={t('tabs.close')}
              onClick={(e) => { e.stopPropagation(); onClose(i); }}
              className={`rounded p-0.5 text-zinc-500 transition-colors hover:bg-white/[0.12] hover:text-white ${tab.active ? '' : 'opacity-0 group-hover:opacity-100'}`}
            ><X size={12} strokeWidth={1.7} /></button>
          )}
        </div>
      ))}
      <button onClick={onAdd} aria-label={t('tabs.add')} title={t('tabs.add')} className="mb-0.5 ms-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white">
        <Plus size={14} strokeWidth={1.7} />
      </button>
    </div>
  );
};
export default PaneTabs;
