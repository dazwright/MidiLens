/**
 * @file PluginProcessor.h
 * @brief Core JUCE `AudioProcessor` for the MidiLens MIDI FX plugin.
 *
 * Schedules sample-accurate MIDI playback in `processBlock` with zero latency,
 * lock-free command/sequence handoff, real-time transpose/speed/velocity transforms,
 * active-note tracking for stuck-note prevention, DAW project state serialization,
 * and a process-wide shared MIDI library cache persisted to disk.
 */
#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_basics/juce_audio_basics.h>
#include <array>
#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <vector>
#include "LockFreeMidiFifo.h"

namespace MidiPreviewer
{

/** Transport clocking mode selectable via the `syncMode` APVTS parameter. */
enum class SyncMode
{
    FollowDAW = 0,    ///< Locks playback position and tempo to the host DAW timeline.
    FreeAudition = 1  ///< Runs an independent internal playhead at the manual BPM.
};

/** Lightweight disk metadata stored for each MIDI file discovered in scanned library folders. */
struct ScannedFileMetadata
{
    juce::String name;
    juce::String relativePath;
    juce::String fullPath;
    juce::int64 sizeBytes { 0 };
};

/**
 * Pure MIDI FX `juce::AudioProcessor` implementing real-time MIDI sequence
 * playback, host transport sync, APVTS automation, and global library persistence.
 */
class MidiPreviewerAudioProcessor : public juce::AudioProcessor
{
public:
    MidiPreviewerAudioProcessor();
    ~MidiPreviewerAudioProcessor() override;

    //==============================================================================
    /** Prepares audio-thread state and resets active/preview note pools for the given sample rate. */
    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    /** Clears tracked note pools and pitch bitmasks when playback stops. */
    void releaseResources() override;

    /** Accepts only disabled audio input/output buses (pure MIDI FX architecture). */
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;

    /** Real-time audio callback: reads host transport, processes commands, and emits sample-accurate MIDI. */
    void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages) override;
    using AudioProcessor::processBlock;

    //==============================================================================
    /** Creates the JUCE 8 `WebBrowserComponent`-hosted React editor. */
    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "MidiLens"; }

    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return true; }
    bool isMidiEffect() const override { return true; }
    double getTailLengthSeconds() const override { return 0.0; }

    //==============================================================================
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    //==============================================================================
    /** Serializes APVTS parameters and WebUI JSON state into the DAW project chunk. */
    void getStateInformation(juce::MemoryBlock& destData) override;
    /** Restores APVTS parameters and WebUI JSON state when reopening a DAW project. */
    void setStateInformation(const void* data, int sizeInBytes) override;

    //==============================================================================
    // Realtime Sequence Management (Lock-Free handoff with deferred deallocation)
    /** Stages an immutable sequence snapshot for atomic swap on the next `processBlock`. */
    void setSequenceSnapshot(std::shared_ptr<const SequenceSnapshot> newSnapshot, bool resetPlayhead = false);
    /** Returns the latest staged or active sequence snapshot (message-thread safe). */
    std::shared_ptr<const SequenceSnapshot> getSequenceSnapshot() const;

    /** Recursively scans `rootFolder` for `.mid` and `.midi` files. */
    static juce::Array<juce::File> scanFolderForMidiFiles(const juce::File& rootFolder, bool searchSubfolders = true);

    /** Sets the active A/B audition loop bounds in PPQ (`endPpq < 0` means full sequence length). */
    void setLoopRangePpq(double startPpq, double endPpq);

    /** Enqueues a lock-free transport or note-audition command for the audio thread. */
    void sendAudioCommand(const AudioCommand& cmd);

    // Persistent WebUI State & Global Scanned Library Metadata (shared across all tracks/instances)
    /** Caches the frontend's serialized UI state JSON (capped at `maxUiStateJsonBytes`). */
    void setSavedUiStateJson(const juce::String& json);
    /** Retrieves the cached frontend UI state JSON. */
    juce::String getSavedUiStateJson() const;
    /** Loads the global shared MIDI library JSON off-thread once, then invokes `onLoaded` on the message thread. */
    void loadGlobalLibraryAsync(std::function<void()> onLoaded);
    /** Appends unique folder paths to the shared global library and schedules a background disk save. */
    void appendScannedFolders(const std::vector<juce::String>& folderPaths);
    /** Returns a copy of all remembered folder paths in the global library. */
    std::vector<juce::String> getScannedFolders() const;
    /** Appends unique scanned MIDI file records to the global library and schedules a background disk save. */
    void appendScannedFiles(const std::vector<ScannedFileMetadata>& files);
    /** Returns a paginated slice of the global library for chunked WebView streaming. */
    std::vector<ScannedFileMetadata> getScannedFilesSlice(size_t offset, size_t count, size_t& outTotal) const;
    /** Returns the total number of indexed MIDI files in the global library. */
    size_t getScannedFilesCount() const;
    /** Clears all folders and files from the global library and persists the empty state to disk. */
    void clearGlobalLibrary();
    /** Keeps a bounded list (max 2) of recent `FileChooser` instances alive across async macOS security callbacks. */
    void retainFileChooser(std::shared_ptr<juce::FileChooser> chooser);

    // Audio Playback State getters for GUI polling
    double getCurrentPlayheadPpq() const { return currentPlayheadPpq.load(std::memory_order_relaxed); }
    bool isAudioPlaying() const;
    double getHostBpm() const { return hostBpm.load(std::memory_order_relaxed); }
    bool isHostBpmDetected() const { return hostBpmDetected.load(std::memory_order_relaxed); }
    int getHostTimeSigNumerator() const { return hostTimeSigNumerator.load(std::memory_order_relaxed); }
    int getHostTimeSigDenominator() const { return hostTimeSigDenominator.load(std::memory_order_relaxed); }
    bool isHostTimeSigDetected() const { return hostTimeSigDetected.load(std::memory_order_relaxed); }
    bool isHostPlaying() const { return hostIsPlaying.load(std::memory_order_relaxed); }
    /** Decodes the lock-free 128-bit active pitch mask into a sorted list of sounding MIDI note numbers. */
    std::vector<int> getActivePitches() const;

    // Parameter layout & APVTS
    juce::AudioProcessorValueTreeState apvts;
    /** Declares all DAW-automatable parameters exposed to Logic Pro / VST3 hosts. */
    static juce::AudioProcessorValueTreeState::ParameterLayout createParameterLayout();

    // Constant parameter IDs
    static constexpr const char* paramTranspose      = "transpose";
    static constexpr const char* paramSpeedMult      = "speedMult";
    static constexpr const char* paramVelocityScale  = "velocityScale";
    static constexpr const char* paramVelocityOffset = "velocityOffset";
    static constexpr const char* paramSyncMode       = "syncMode";
    static constexpr const char* paramLoop           = "loop";
    static constexpr const char* paramManualTempo    = "manualTempo";

private:
    /** Drains the lock-free command queue on the audio thread and handles transport/audition actions. */
    void handleIncomingCommands(juce::MidiBuffer& midiMessages);
    /** Emits explicit Note-Offs for all tracked notes plus CC123/CC120 across all 16 MIDI channels. */
    void flushAllNotesOff(juce::MidiBuffer& midiMessages);
    /** Recomputes the lock-free 128-bit sounding-pitch bitmask for GUI visualizer telemetry. */
    void updateActivePitchBitmask();

    // Lock-free double/triple buffer sequence exchange
    std::shared_ptr<const SequenceSnapshot> activeSequence { nullptr };
    std::atomic<bool> newSequenceAvailable { false };
    std::atomic<bool> resetPlayheadOnSwap { false };
    std::shared_ptr<const SequenceSnapshot> pendingSequence { nullptr };
    std::shared_ptr<const SequenceSnapshot> retiredSequence { nullptr };
    mutable std::mutex sequenceExchangeMutex;

    // Persistent WebUI JSON across editor close/reopen and DAW project saves
    static constexpr int maxUiStateJsonBytes = 2 * 1024 * 1024;
    mutable std::mutex uiStateMutex;
    juce::String savedUiStateJson;
    std::vector<std::shared_ptr<juce::FileChooser>> retainedFileChoosers;

    static juce::File getGlobalLibraryFile();

    // Lock-free Command FIFO
    LockFreeCommandQueue<AudioCommand, 128> commandQueue;

    // Active sounding notes tracking for clean note-off dispatch
    struct ActiveNote
    {
        int channel;
        int noteNumber;
        double endPpq;
    };
    std::array<ActiveNote, 128> activeNotePool {};
    int activeNoteCount { 0 };

    // One-shot preview audition notes triggered from PianoRoll keys/dragging
    struct PreviewNote
    {
        int channel;
        int noteNumber;
        int samplesRemaining;
    };
    std::array<PreviewNote, 16> previewNotePool {};
    int previewNoteCount { 0 };

    // Lock-free bitmask of active MIDI pitches (0..127) for ChordVisualizer telemetry
    std::atomic<uint64_t> activePitchBitsLow { 0 };
    std::atomic<uint64_t> activePitchBitsHigh { 0 };

    // Playback state atomics
    std::atomic<double> currentPlayheadPpq { 0.0 };
    std::atomic<double> loopStartPpq { 0.0 };
    std::atomic<double> loopEndPpq { -1.0 };
    std::atomic<bool> isPlaying { false };
    std::atomic<double> hostBpm { 120.0 };
    std::atomic<bool> hostBpmDetected { false };
    std::atomic<int> hostTimeSigNumerator { 4 };
    std::atomic<int> hostTimeSigDenominator { 4 };
    std::atomic<bool> hostTimeSigDetected { false };
    std::atomic<bool> hostIsPlaying { false };
    std::atomic<bool> pendingAllNotesOff { false };

    // Cached audio parameters (updated per block)
    std::atomic<float>* transposeParam { nullptr };
    std::atomic<float>* speedMultParam { nullptr };
    std::atomic<float>* velocityScaleParam { nullptr };
    std::atomic<float>* velocityOffsetParam { nullptr };
    std::atomic<float>* syncModeParam { nullptr };
    std::atomic<float>* loopParam { nullptr };
    std::atomic<float>* manualTempoParam { nullptr };

    double sampleRate { 44100.0 };
    double lastPpqPosition { 0.0 };
    bool wasHostPlaying { false };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MidiPreviewerAudioProcessor)
};

} // namespace MidiPreviewer
