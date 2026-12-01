/**
 * @file juceBridge.ts
 * @description Bidirectional communication bridge between the React WebUI and the native
 * JUCE 8 `WebBrowserComponent` host (`window.__JUCE__.backend`), plus safe binary <-> Base64
 * encoding helpers for transferring raw `.mid` files across the JS/C++ boundary.
 */

/** Minimal shape of the JUCE 8 native WebView backend object injected on `window.__JUCE__`. */
export interface JuceBackend {
  addEventListener: (eventId: string, fn: (payload: any) => void) => [string, number] | unknown;
  removeEventListener?: (token: any) => void;
  emitEvent: (eventId: string, payload: any) => void;
}

declare global {
  interface Window {
    __JUCE__?: {
      backend?: JuceBackend;
      initialisationData?: Record<string, unknown>;
    };
  }
}

/**
 * Returns the active JUCE 8 native backend handle when running inside the AU/VST3/Standalone
 * WebView, or `null` when running in a standard web browser.
 */
export function getJuceBackend(): JuceBackend | null {
  if (typeof window !== 'undefined' && window.__JUCE__?.backend) {
    return window.__JUCE__.backend;
  }
  return null;
}

/**
 * Returns `true` when hosted inside the compiled JUCE native plugin/app shell.
 */
export function isJuceNative(): boolean {
  return getJuceBackend() !== null;
}

/**
 * Sends a named JSON event from the WebUI to the C++ `MidiLensAudioProcessorEditor`.
 * Safely no-ops and returns `false` when running outside JUCE.
 */
export function emitToJuce(eventId: string, payload: unknown = {}): boolean {
  const backend = getJuceBackend();
  if (!backend) return false;
  try {
    backend.emitEvent(eventId, payload);
    return true;
  } catch (err) {
    console.error(`[MidiLens JUCE Bridge] Failed to emit "${eventId}":`, err);
    return false;
  }
}

/**
 * Subscribes to a named event pushed from C++ via `emitEventIfBrowserIsVisible`.
 * Returns an unsubscribe cleanup function suitable for React `useEffect` teardown.
 */
export function onJuceEvent(eventId: string, handler: (payload: any) => void): () => void {
  const backend = getJuceBackend();
  if (!backend) return () => {};
  const token = backend.addEventListener(eventId, handler);
  return () => {
    try {
      if (backend.removeEventListener && token !== undefined) {
        backend.removeEventListener(token);
      }
    } catch {
      // ignore cleanup errors
    }
  };
}

/**
 * Encodes a `Uint8Array` (such as a serialized `.mid` file) into Base64 in 32 KB chunks
 * to avoid call-stack overflow errors with `String.fromCharCode.apply` on large buffers.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    chunks.push(String.fromCharCode.apply(null, Array.from(slice)));
  }
  return btoa(chunks.join(''));
}

/**
 * Decodes a Base64-encoded binary payload received from C++ (e.g., a disk `.mid` file)
 * into a raw `ArrayBuffer` for `parseMidiFile()`.
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}
