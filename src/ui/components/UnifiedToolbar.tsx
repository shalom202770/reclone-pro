import React from 'react';
import { ChevronRight, ChevronLeft, ArrowUp, Search, LayoutList, LayoutGrid, Link2, FolderPlus } from 'lucide-react';

export const UnifiedToolbar = ({ remote, path }: { remote: string, path: string }) => {
  return (
    <div className="h-full flex items-center gap-3 px-3">
      <div className="flex bg-white/5 rounded-md p-0.5">
        <button className="p-1 hover:bg-white/10 rounded"><ChevronRight size={16}/></button>
        <button className="p-1 hover:bg-white/10 rounded"><ChevronLeft size={16}/></button>
        <button className="p-1 hover:bg-white/10 rounded"><ArrowUp size={16}/></button>
      </div>
      <div className="flex-1 bg-black/20 rounded px-3 py-1 text-xs text-white/60 font-mono truncate">{remote || 'Storage'} / {path}</div>
      <div className="flex items-center gap-2">
        <button className="p-1.5 hover:bg-white/10 rounded"><Link2 size={16}/></button>
        <button className="p-1.5 hover:bg-white/10 rounded"><FolderPlus size={16}/></button>
        <button className="p-1.5 hover:bg-white/10 rounded"><LayoutList size={16}/></button>
        <button className="p-1.5 hover:bg-white/10 rounded"><LayoutGrid size={16}/></button>
      </div>
    </div>
  );
};
export default UnifiedToolbar;
