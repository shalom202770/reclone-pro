import React, { ReactNode } from 'react';

export const MainLayout = ({ sidebar, toolbar, children }: { sidebar: ReactNode, toolbar: ReactNode, children: ReactNode }) => (
  <div className="flex h-screen w-screen bg-zinc-950 text-white overflow-hidden" dir="rtl">
    <div className="w-64 h-full border-l border-white/[0.08] bg-zinc-950/40 backdrop-blur-md pt-10">
      {sidebar}
    </div>
    <div className="flex-1 flex flex-col h-full bg-zinc-900/40">
      <div className="h-14 border-b border-white/[0.08] backdrop-blur-md mac-drag-region pr-20">{toolbar}</div>
      <div className="flex-1 overflow-hidden flex flex-row">{children}</div>
    </div>
  </div>
);
export default MainLayout;
