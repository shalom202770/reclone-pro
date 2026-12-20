import React, { useState, useEffect } from 'react';
import { HardDrive, Cloud, Layers, Settings, ChevronDown, ChevronLeft, Monitor, FileText, Download, Bell } from 'lucide-react';
import type { RemoteInfo } from '../../types';

export const Sidebar = ({ onSelect }: { onSelect: (remote: string, path: string) => void }) => {
  const [remotes, setRemotes] = useState<RemoteInfo[]>([]);

  useEffect(() => {
    window.electronAPI?.listRemotes().then(setRemotes);
  }, []);

  return (
    <div className="flex flex-col h-full text-zinc-300">
      <div className="px-4 mb-4 text-xs font-bold text-zinc-500 uppercase">מועדפים</div>
      <button onClick={() => onSelect('local', '/')} className="flex items-center px-4 py-1.5 hover:bg-white/10 gap-2 text-sm"><Monitor size={14}/> Desktop</button>
      <div className="px-4 mt-6 mb-4 text-xs font-bold text-zinc-500 uppercase">חשבונות</div>
      {remotes.map(r => (
        <button key={r.name} onClick={() => onSelect(r.name, '/')} className="flex items-center px-4 py-1.5 hover:bg-white/10 gap-2 text-sm">
          {r.isLocal ? <HardDrive size={14}/> : <Cloud size={14}/>} {r.name}
        </button>
      ))}
      <div className="mt-auto p-4 border-t border-white/5">
        <button className="flex items-center gap-2 text-sm text-zinc-400 hover:text-white"><Settings size={14}/> הגדרות</button>
      </div>
    </div>
  );
};
export default Sidebar;
