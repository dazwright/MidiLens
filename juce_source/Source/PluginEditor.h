/**
 * @file PluginEditor.h
 * @brief JUCE 8 `AudioProcessorEditor` hosting the embedded offline React WebUI
 * inside a `juce::WebBrowserComponent`, wiring bidirectional native events,
 * 30 Hz diff-checked DAW telemetry, Finder folder scanning, cloud file loading,
 * and native OS Drag-to-DAW MIDI export.
 */
#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_gui_extra/juce_gui_extra.h>
#include <atomic>
#include <memory>
#include <optional>
#include "PluginProcessor.h"

namespace MidiPreviewer
{

/**
 * Plugin editor window hosting the compiled React frontend (`WebUIData`) and
 * bridging native macOS/Windows file I/O, drag-and-drop, and audio-processor state.
 */
class MidiPreviewerAudioProcessorEditor : public juce::AudioProcessorEditor,
                                          public juce::DragAndDropContainer,
                                          public juce::FileDragAndDropTarget,
                                          private juce::Timer
{
public:
    explicit MidiPreviewerAudioProcessorEditor(MidiPreviewerAudioProcessor&);
    ~MidiPreviewerAudioProcessorEditor() override;

    void paint(juce::Graphics&) override;
    void resized() override;

    // External OS File / Folder Drag & Drop into Plugin Window
    /** Returns true if any dragged path is a directory or `.mid`/`.midi` file. */
    bool isInterestedInFileDrag(const juce::StringArray& files) override;
    /** Loads a dropped MIDI file immediately, or scans dropped directories asynchronously. */
    void filesDropped(const juce::StringArray& files, int x, int y) override;

private:
    /** 30 Hz telemetry loop that emits `dawTelemetry` only when playhead/tempo/pitch state changes. */
    void timerCallback() override;

    /** Serves embedded offline assets (`index.html`, `app.js`, `icon.svg`) from `WebUIData`. */
    std::optional<juce::WebBrowserComponent::Resource> getResource(const juce::String& url);

    // Bidirectional Native Bridge Event Handlers (JS -> C++)
    /** Emits host environment, saved UI state, and kicks off chunked global library streaming. */
    void handleFrontendReady();
    /** Converts a JSON sequence payload into a sorted `SequenceSnapshot` for the audio thread. */
    void handleSyncSequence(const juce::var& rawPayload);
    /** Syncs frontend parameter changes into the APVTS and A/B loop bounds. */
    void handleSyncParams(const juce::var& rawPayload);
    /** Dispatches play/pause/stop/seek transport commands to the lock-free audio queue. */
    void handleTransportCommand(const juce::var& rawPayload);
    /** Triggers a one-shot preview note on the audio thread (e.g. piano key click). */
    void handleAuditionNote(const juce::var& rawPayload);
    /** Opens a native multi-directory chooser to add MIDI folders to the global library. */
    void handleNativeScanFolder();
    /** Opens a native `.mid`/`.midi` file picker to load a single custom file. */
    void handleNativeOpenFile();
    /** Loads a previously scanned library file by its native path (with macOS cloud hydration). */
    void handleNativeLoadFile(const juce::var& rawPayload);
    /** Decodes a Base64 `.mid` payload from JS and saves it via a native Save File dialog. */
    void handleNativeSaveMidi(const juce::var& rawPayload);
    /** Writes a temporary `.mid` clip and starts an OS-level drag session onto a DAW track. */
    void handleNativeDragMidiToDaw(const juce::var& rawPayload);
    /** Stores serialized frontend UI state JSON on the processor for DAW project recall. */
    void handleSaveUiState(const juce::var& rawPayload);
    /** Cancels any active library stream and clears the shared global library store. */
    void handleClearScannedLibrary();
    /** Re-scans all remembered native library folders for newly added MIDI files. */
    void handleRescanSavedFolders();

    /** Scans one or more selected directories on a worker thread and notifies the WebView. */
    void scanDirectoriesAsync(const juce::Array<juce::File>& directories);
    /** Re-indexes remembered folder paths on a worker thread and streams updates if counts changed. */
    void refreshSavedFoldersAsync(const std::vector<juce::String>& folderPaths);
    /** Streams the global library to the WebView in 800-item chunks spaced 4 ms apart. */
    void streamLibraryToWebView(bool fromRescan = false);
    /** Emits an empty final `libraryChunk` event to dismiss rescan spinners when nothing changed. */
    void emitRescanComplete(size_t totalCount);
    /** Reads a `.mid` file off-thread, Base64-encodes it, and emits `midiFileLoaded` or `midiFileLoadError`. */
    void loadAndEmitSingleFile(const juce::File& midiFile, const juce::String& sourceType, int index);

    /** Snapshot of the previous telemetry frame used to suppress redundant WebView IPC traffic. */
    struct LastTelemetryState
    {
        double playheadPpq { -1.0 };
        bool isPlaying { false };
        double hostBpm { -1.0 };
        bool hostBpmDetected { false };
        int hostTimeSigNum { 4 };
        int hostTimeSigDenom { 4 };
        bool hostTimeSigDetected { false };
        bool hostIsPlaying { false };
        bool isDawConnected { false };
        std::vector<int> activePitches;
        bool initialized { false };
    };

    MidiPreviewerAudioProcessor& audioProcessor;
    bool isFrontendReady { false };
    std::shared_ptr<std::atomic<bool>> libraryStreamCancelFlag;
    std::shared_ptr<juce::FileChooser> activeFileChooser;
    std::unique_ptr<juce::WebBrowserComponent> webBrowser;
    LastTelemetryState lastTelemetry;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MidiPreviewerAudioProcessorEditor)
};

} // namespace MidiPreviewer
