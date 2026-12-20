import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n/context';
import './index.css';
import { applyFolderColor, applyGlass, applyTheme, loadFolderColor, loadGlass, loadTheme } from './ui/lib/appSettings';

// paint the saved look before the first frame, so there is no flash of the wrong theme
applyTheme(loadTheme(), false);
applyFolderColor(loadFolderColor(), false);
applyGlass(loadGlass(), false);

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>
);
