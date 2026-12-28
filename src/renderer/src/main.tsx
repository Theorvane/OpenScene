import React from 'react';
import { createRoot } from 'react-dom/client';
import { AiDomainModelProvider } from './AiDomainModelContext';

import { App } from './App';
import { ChatGptAuthProvider } from './ChatGptAuthContext';
import { LlmProvider } from './LlmProviderContext';
import './styles.css';
import '../styles/theme-palettes.css';
import '../styles/design-roles.css';
import '../styles/ui-tokens.css';
import '../styles/ui-primitives.css';
import '@theorvane/design-system/tokens.css';
import '@theorvane/design-system/themes/all.css';
import '../styles/theme-families.css';
import { bootstrapRendererTheme, ThemeProvider } from './ThemeProvider';
import { bootstrapLanguage } from './i18n';

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error('Renderer root element was not found.');
}

bootstrapRendererTheme();
bootstrapLanguage();

// Platform flag for titlebar layout: macOS reserves room for the traffic lights
// inside the product chrome when the native titlebar is hidden.
const platform = navigator.platform.toLowerCase();
document.documentElement.dataset.platform = platform.includes('mac') ? 'darwin' : platform.includes('win') ? 'win32' : 'linux';

createRoot(rootElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <LlmProvider>
        <ChatGptAuthProvider>
            <AiDomainModelProvider>
            <App />
          </AiDomainModelProvider>
        </ChatGptAuthProvider>
      </LlmProvider>
    </ThemeProvider>
  </React.StrictMode>
);
