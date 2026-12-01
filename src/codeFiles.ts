/**
 * @file codeFiles.ts
 * @description Manifest of all native JUCE 8 C++, CMake, macOS installer, CI, and compiled
 * WebUI source files displayed in the Code Explorer and packaged into the downloadable ZIP.
 * Loaded lazily on demand so the main browser simulator never retains raw file strings in RAM.
 */

import { CodeFileEntry } from './types';

// Native C++ JUCE 8 DSP & Host Bridge Sources
import processorH from '../juce_source/Source/PluginProcessor.h?raw';
import processorCpp from '../juce_source/Source/PluginProcessor.cpp?raw';
import editorH from '../juce_source/Source/PluginEditor.h?raw';
import editorCpp from '../juce_source/Source/PluginEditor.cpp?raw';
import lockFreeFifoH from '../juce_source/Source/LockFreeMidiFifo.h?raw';
import cmakeLists from '../juce_source/CMakeLists.txt?raw';
import readmeMd from '../juce_source/README.md?raw';
import githubWorkflowYml from '../juce_source/.github/workflows/build.yml?raw';
import installLocalAuSh from '../juce_source/install_local_au.sh?raw';
import installAuCommand from '../juce_source/install_au.command?raw';
import cloudFileReaderH from '../juce_source/Source/CloudFileReader.h?raw';
import cloudFileReaderMm from '../juce_source/Source/CloudFileReader.mm?raw';

// Pre-compiled Offline JUCE 8 WebUI Assets (Embedded into BinaryData via CMake)
import webUiIndexHtml from '../juce_source/WebUI/index.html?raw';
import webUiAppJs from '../juce_source/WebUI/app.js?raw';
import webUiIconSvg from '../juce_source/WebUI/icon.svg?raw';

// Branded macOS (.pkg) & Windows (Inno Setup .exe) Installer Scripts & Daz Corp Logo Assets
import installerDistributionXml from '../juce_source/installer/distribution.xml?raw';
import installerWelcomeHtml from '../juce_source/installer/welcome.html?raw';
import installerWindowsIss from '../juce_source/installer/installer.iss?raw';
import installerDazLogoPngUrl from '../juce_source/installer/daz_corp_logo.png?url';
import installerMacBgPngUrl from '../juce_source/installer/macos_background.png?url';
import installerWinLargeBmpUrl from '../juce_source/installer/daz_corp_wizard_large.bmp?url';
import installerWinSmallBmpUrl from '../juce_source/installer/daz_corp_wizard_small.bmp?url';
import installerWinIconIcoUrl from '../juce_source/installer/daz_corp_setup.ico?url';

/** Binary Daz Corp logo assets packaged into the `installer/` directory of the downloadable JUCE ZIP. */
const INSTALLER_BINARY_ASSETS: { path: string; url: string }[] = [
  { path: 'installer/daz_corp_logo.png', url: installerDazLogoPngUrl },
  { path: 'installer/macos_background.png', url: installerMacBgPngUrl },
  { path: 'installer/daz_corp_wizard_large.bmp', url: installerWinLargeBmpUrl },
  { path: 'installer/daz_corp_wizard_small.bmp', url: installerWinSmallBmpUrl },
  { path: 'installer/daz_corp_setup.ico', url: installerWinIconIcoUrl },
];

export const JUCE_CODE_FILES: CodeFileEntry[] = [
  {
    filename: 'PluginEditor.h',
    path: 'Source/PluginEditor.h',
    language: 'cpp',
    category: 'GUI Canvas',
    description: 'JUCE 8 WebBrowserComponent editor header with offline BinaryData ResourceProvider, native Finder dialogs, and DAW drag-and-drop.',
    content: editorH,
  },
  {
    filename: 'PluginEditor.cpp',
    path: 'Source/PluginEditor.cpp',
    language: 'cpp',
    category: 'GUI Canvas',
    description: 'JUCE 8 WebBrowserComponent implementation embedding the exact React + Tailwind v4 Studio Rack UI with bidirectional C++ DAW bridge.',
    content: editorCpp,
  },
  {
    filename: 'index.html',
    path: 'WebUI/index.html',
    language: 'html',
    category: 'GUI Canvas',
    description: 'Sandbox-safe offline HTML shell with zero external CDN/font dependencies and single-copy inlined Tailwind v4 stylesheet for Logic Pro AUHostingService.',
    content: webUiIndexHtml,
  },
  {
    filename: 'app.js',
    path: 'WebUI/app.js',
    language: 'javascript',
    category: 'GUI Canvas',
    description: 'Self-contained production bundle of the full MidiLens React UI (Library Organiser, Preset Drawer, Piano Roll & Arp).',
    content: webUiAppJs,
  },
  {
    filename: 'icon.svg',
    path: 'WebUI/icon.svg',
    language: 'xml',
    category: 'GUI Canvas',
    description: 'Embedded vector brandplate emblem served directly from JUCE BinaryData.',
    content: webUiIconSvg,
  },
  {
    filename: 'install_au.command',
    path: 'install_au.command',
    language: 'bash',
    category: 'Install Script',
    description: 'Double-clickable macOS Finder command to build and install MidiLens AU into ~/Library/Audio/Plug-Ins/Components/ without an Apple Developer account.',
    content: installAuCommand,
  },
  {
    filename: 'install_local_au.sh',
    path: 'install_local_au.sh',
    language: 'bash',
    category: 'Install Script',
    description: '1-click Terminal script to configure CMake, compile AU with embedded WebUI BinaryData, ad-hoc codesign, and reset Logic Pro AUHostingService.',
    content: installLocalAuSh,
  },
  {
    filename: 'distribution.xml',
    path: 'installer/distribution.xml',
    language: 'xml',
    category: 'Install Script',
    description: 'macOS productbuild Distribution XML incorporating the Daz Corp sidebar logo (Light & Dark Mode) and branded Welcome screen.',
    content: installerDistributionXml,
  },
  {
    filename: 'welcome.html',
    path: 'installer/welcome.html',
    language: 'html',
    category: 'Install Script',
    description: 'macOS .pkg Installer Welcome screen displaying the Daz Corp logo and selectable AU, VST3, and Standalone components.',
    content: installerWelcomeHtml,
  },
  {
    filename: 'installer.iss',
    path: 'installer/installer.iss',
    language: 'ini',
    category: 'Install Script',
    description: 'Windows Inno Setup 6 installer script branded with Daz Corp wizard banners (164x314 & 55x58 BMP) and multi-size .ico setup icon.',
    content: installerWindowsIss,
  },
  {
    filename: 'CMakeLists.txt',
    path: 'CMakeLists.txt',
    language: 'cmake',
    category: 'Configuration',
    description: 'Universal CMake setup for AU MIDI FX (Logic Pro), VST3, Standalone, JUCE 8.0.4 WebBrowserComponent, WebKit linkage, and MidiLensWebUIData BinaryData.',
    content: cmakeLists,
  },
  {
    filename: 'build.yml',
    path: '.github/workflows/build.yml',
    language: 'yaml',
    category: 'Configuration',
    description: 'Automated GitHub Actions CI/CD workflow that compiles and packages Daz Corp branded macOS .pkg and Windows .exe installers in the cloud.',
    content: githubWorkflowYml,
  },
  {
    filename: 'PluginProcessor.h',
    path: 'Source/PluginProcessor.h',
    language: 'cpp',
    category: 'Processor DSP',
    description: 'Header for MidiPreviewerAudioProcessor with lock-free MIDI playback, preview note auditioning, active pitch bitmask, and state persistence.',
    content: processorH,
  },
  {
    filename: 'PluginProcessor.cpp',
    path: 'Source/PluginProcessor.cpp',
    language: 'cpp',
    category: 'Processor DSP',
    description: 'Implementation of sample-accurate MIDI FX engine, DAW key-signature & transport telemetry, recursive folder scanner, streaming JSON library store, and APVTS.',
    content: processorCpp,
  },
  {
    filename: 'LockFreeMidiFifo.h',
    path: 'Source/LockFreeMidiFifo.h',
    language: 'cpp',
    category: 'Processor DSP',
    description: 'Header for lock-free command FIFO and immutable sequence snapshot structs.',
    content: lockFreeFifoH,
  },
  {
    filename: 'CloudFileReader.h',
    path: 'Source/CloudFileReader.h',
    language: 'cpp',
    category: 'Export / I/O',
    description: 'Cross-platform header for on-demand cloud-hydrated MIDI file reading.',
    content: cloudFileReaderH,
  },
  {
    filename: 'CloudFileReader.mm',
    path: 'Source/CloudFileReader.mm',
    language: 'cpp',
    category: 'Export / I/O',
    description: 'macOS Objective-C++ NSFileCoordinator & File Provider hydration reader for Google Drive / iCloud Drive online-only MIDI files.',
    content: cloudFileReaderMm,
  },
  {
    filename: 'README.md',
    path: 'README.md',
    language: 'markdown',
    category: 'Documentation',
    description: 'Complete macOS Logic Pro setup, AU MIDI FX validation (auval), and code-signing instructions.',
    content: readmeMd,
  },
];

/**
 * Dynamically loads JSZip, packages every entry in `JUCE_CODE_FILES` into a single
 * `MidiLens_JUCE_Project.zip` archive (preserving Unix +x permissions on `.sh`/`.command` scripts),
 * and triggers a browser download.
 */
export async function downloadJuceProjectZip(): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const folder = zip.folder('MidiLens_JUCE_Project');

  for (const f of JUCE_CODE_FILES) {
    const isExec = f.path.endsWith('.sh') || f.path.endsWith('.command');
    folder?.file(f.path, f.content, {
      unixPermissions: isExec ? 0o755 : 0o644,
    });
  }

  // Bundle binary Daz Corp logo assets (PNG, BMP, ICO) for macOS .pkg and Windows Inno Setup installers
  await Promise.all(
    INSTALLER_BINARY_ASSETS.map(async (asset) => {
      const res = await fetch(asset.url);
      if (res.ok) {
        const buffer = await res.arrayBuffer();
        folder?.file(asset.path, buffer, { unixPermissions: 0o644 });
      }
    }),
  );

  const content = await zip.generateAsync({ type: 'blob', platform: 'UNIX' });
  const url = URL.createObjectURL(content);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'MidiLens_JUCE_Project.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

