import React, { ReactNode } from 'react';

export const MainLayout = ({ sidebar, toolbar, bottom, children }: { sidebar: ReactNode, toolbar: ReactNode, bottom?: ReactNode, children: ReactNode }) => (
  <div className="flex h-screen w-screen overflow-hidden bg-transparent text-white" dir="rtl">
    {/* pt-10 keeps the macOS window buttons clear of the first section title */}
    <div className="h-full w-60 shrink-0 border-l border-white/[0.08] rc-bg-side backdrop-blur-xl pt-10">
      {sidebar}
    </div>
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <div className="h-14 shrink-0 border-b border-white/[0.08] rc-bg-bar backdrop-blur-md mac-drag-region pr-20">{toolbar}</div>
      <div className="flex min-h-0 flex-1 flex-row overflow-hidden">{children}</div>
      {bottom}
    </div>
  </div>
);
export default MainLayout;
