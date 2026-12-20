import React, { useState, useEffect, useCallback } from 'react';
import { RcloneItem } from '../../types';
import { Folder, File, Loader2 } from 'lucide-react';

const formatBytes = (bytes: number) => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

export const FileBrowser = ({ remote, path, onNavigate }: { remote: string, path: string, onNavigate: (p: string) => void }) => {
  const [items, setItems] = useState<RcloneItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const loadItems = useCallback(async () => {
    if (!remote) return;
    setLoading(true);
    try {
      const data = await window.electronAPI!.listItems(remote, path);
      setItems(data || []);
      setSelected(new Set());
    } finally {
      setLoading(false);
    }
  }, [remote, path]);

  useEffect(() => { loadItems(); }, [loadItems]);

  const toggleSelect = (path: string, multi: boolean) => {
    setSelected(prev => {
      const next = multi ? new Set(prev) : new Set();
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-black/20">
      <div className="flex items-center gap-2 p-2 border-b border-white/5 bg-zinc-900/50">
        <span className="text-xs text-zinc-400 font-mono" dir="ltr">{remote}:{path}</span>
      </div>
      
      <div className="flex-1 overflow-auto">
        {loading ? (
            <div className="h-full flex items-center justify-center text-zinc-500"><Loader2 className="animate-spin mr-2"/> טוען...</div>
        ) : (
            <table className="w-full text-sm border-collapse">
                <thead>
                    <tr className="text-zinc-500 text-xs border-b border-white/5 sticky top-0 bg-zinc-900/90 backdrop-blur">
                        <th className="text-right p-2 font-medium">שם</th>
                        <th className="text-right p-2 font-medium w-24">גודל</th>
                        <th className="text-right p-2 font-medium w-28">תאריך</th>
                    </tr>
                </thead>
                <tbody>
                    {items.map(item => (
                        <tr key={item.Path} 
                            className={`border-b border-white/5 cursor-pointer ${selected.has(item.Path) ? 'bg-sky-500/15' : 'hover:bg-white/5'}`}
                            onClick={(e) => toggleSelect(item.Path, e.metaKey || e.ctrlKey)}
                            onDoubleClick={() => item.IsDir && onNavigate(item.Path)}>
                            <td className="p-2 flex items-center gap-2 truncate">
                                {item.IsDir ? <Folder className="text-sky-400 fill-sky-400/20" size={16}/> : <File size={16} className="text-zinc-500"/>}
                                {item.Name}
                            </td>
                            <td className="p-2 text-zinc-400 text-xs font-mono whitespace-nowrap">{item.IsDir ? '--' : formatBytes(item.Size)}</td>
                            <td className="p-2 text-zinc-400 text-xs whitespace-nowrap">{new Date(item.ModTime).toLocaleDateString()}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        )}
      </div>
      <div className="p-2 border-t border-white/5 text-xs text-zinc-500 bg-zinc-900/50">
        {items.length} פריטים | {selected.size} נבחרו
      </div>
    </div>
  );
};
export default FileBrowser;
