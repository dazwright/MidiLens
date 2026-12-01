/**
 * @file pluginMain.tsx
 * @description Dedicated React entry point compiled by `scripts/build-juce-webui.mjs` into
 * `juce_source/WebUI/app.js` for the native AU/VST3/Standalone JUCE 8 `WebBrowserComponent`.
 * Mounts only `PluginSimulator` directly at full viewport size without the web-only shell.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PluginSimulator } from './components/PluginSimulator';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div className="w-screen h-screen bg-[#141618] text-neutral-200 antialiased overflow-y-auto overflow-x-hidden flex flex-col select-none">
      <PluginSimulator />
    </div>
  </StrictMode>
);
