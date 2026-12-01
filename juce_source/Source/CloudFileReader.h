/**
 * @file CloudFileReader.h
 * @brief Platform-specific macOS helpers for hydrating cloud-backed files
 * (Google Drive / iCloud Drive File Provider items) and initiating native
 * AppKit OS file drag sessions directly from a DAW-hosted WebView window.
 */
#pragma once

#include <juce_core/juce_core.h>
#include <cstdint>
#include <vector>

namespace MidiPreviewer
{

/** Result returned by {@link readFileWithCloudHydration}. */
struct CloudFileReadResult
{
    bool success { false };
    std::vector<uint8_t> bytes;
    juce::String errorMessage;
};

/**
 * Reads a local or macOS File Provider / CloudStorage file (e.g. Google Drive,
 * iCloud Drive), triggering download hydration via `NSFileCoordinator` when needed.
 *
 * @warning Must be called from a background thread (never the audio thread or UI
 * message thread), as cloud hydration may block waiting for network I/O up to `timeoutMs`.
 */
CloudFileReadResult readFileWithCloudHydration(const juce::File& file, int timeoutMs = 15000);

/**
 * Initiates a native macOS `NSDraggingSession` carrying `midiFile` from the
 * host `NSView` (`nativeViewHandle`), bypassing `WKWebView`'s stale
 * `[NSApp currentEvent]` limitations inside Logic Pro and other AU/VST3 hosts.
 *
 * @return true if the OS dragging session started successfully.
 */
bool startExternalMidiFileDrag(void* nativeViewHandle, const juce::File& midiFile);

} // namespace MidiPreviewer
