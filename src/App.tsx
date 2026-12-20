import React, { useState } from 'react';
import { MainLayout } from './ui/layout/MainLayout';
import { Sidebar } from './ui/layout/Sidebar';
import { UnifiedToolbar } from './ui/components/UnifiedToolbar';
import { FileBrowser } from './ui/components/FileBrowser';

const App = () => {
  const [pane1, setPane1] = useState({ remote: 'Local Mac', path: '/' });
  const [pane2, setPane2] = useState({ remote: 'Local Mac', path: '/' });

  return (
    <MainLayout
      sidebar={<Sidebar onSelect={(remote, path) => setPane1({ remote, path })} />}
      toolbar={<UnifiedToolbar remote={pane1.remote} path={pane1.path} />}
    >
      <FileBrowser remote={pane1.remote} path={pane1.path} onNavigate={(p) => setPane1({ ...pane1, path: p })} />
      <div className="w-px bg-white/10" />
      <FileBrowser remote={pane2.remote} path={pane2.path} onNavigate={(p) => setPane2({ ...pane2, path: p })} />
    </MainLayout>
  );
};
export default App;
