; =============================================================================
; MidiLens Windows x64 Installer Script (Inno Setup 6) — Daz Corp
; =============================================================================
; Incorporates the Daz Corp logo in:
;   - SetupIconFile        : Installer executable & Add/Remove Programs icon
;   - WizardImageFile      : 164x314 Welcome & Finish side banner (24-bit BMP)
;   - WizardSmallImageFile : 55x58 top-right header badge (24-bit BMP)
;
; Local build usage (from juce_source/):
;   iscc.exe installer\installer.iss
;
; CI / custom build directory override:
;   iscc.exe "/DBuildDir=C:\path\to\build\MidiPreviewer_artefacts\Release" "/O." installer\installer.iss
; =============================================================================

#ifndef BuildDir
  #define BuildDir "..\build\MidiPreviewer_artefacts\Release"
#endif

#ifndef OutputDir
  #define OutputDir ".."
#endif

[Setup]
AppId={{8F6D7C4A-2B9E-4D1F-A3C8-5E71B4A90D2E}
AppName=MidiLens
AppVersion=1.0.0
AppVerName=MidiLens 1.0.0
AppPublisher=Daz Corp
DefaultDirName={autopf}\Daz Corp\MidiLens
DefaultGroupName=Daz Corp\MidiLens
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
OutputDir={#OutputDir}
OutputBaseFilename=MidiLens-Windows-Installer
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
WizardImageFile=daz_corp_wizard_large.bmp
WizardSmallImageFile=daz_corp_wizard_small.bmp
WizardImageStretch=no
SetupIconFile=daz_corp_setup.ico
UninstallDisplayIcon={app}\MidiLens.exe
UninstallDisplayName=MidiLens 1.0.0 (Daz Corp)

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Types]
Name: "full"; Description: "Full installation (VST3 Plugin + Standalone App)"
Name: "vst3only"; Description: "VST3 Plugin only"
Name: "custom"; Description: "Custom installation"; Flags: iscustom

[Components]
Name: "vst3"; Description: "VST3 Plugin (64-bit) — Ableton Live, Cubase, FL Studio, Reaper, Studio One"; Types: full vst3only custom; Flags: fixed
Name: "standalone"; Description: "Standalone Desktop Application (MidiLens.exe)"; Types: full custom

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Components: standalone; Flags: unchecked

[Files]
; 64-bit VST3 bundle installed into standard system VST3 directory
Source: "{#BuildDir}\VST3\MidiLens.vst3\*"; DestDir: "{commoncf64}\VST3\MidiLens.vst3"; Components: vst3; Flags: ignoreversion recursesubdirs createallsubdirs

; Standalone 64-bit desktop executable
Source: "{#BuildDir}\Standalone\MidiLens.exe"; DestDir: "{app}"; Components: standalone; Flags: ignoreversion

[Icons]
Name: "{group}\MidiLens"; Filename: "{app}\MidiLens.exe"; Components: standalone
Name: "{group}\Uninstall MidiLens"; Filename: "{uninstallexe}"
Name: "{autodesktop}\MidiLens"; Filename: "{app}\MidiLens.exe"; Components: standalone; Tasks: desktopicon

[Run]
Filename: "{app}\MidiLens.exe"; Description: "Launch MidiLens Standalone"; Components: standalone; Flags: nowait postinstall skipifsilent
