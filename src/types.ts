/**
 * @file types.ts
 * @description Central TypeScript data contracts shared across MidiLens's MIDI parser,
 * key/chord analyzers, piano-roll editor, audio engine, library browser, and JUCE bridge.
 */

/** Supported musical scale modes used for scale highlighting, scale locking, and harmonization. */
export type ScaleType =
  | 'chromatic'
  | 'major'
  | 'minor' // natural minor / aeolian
  | 'harmonic_minor'
  | 'melodic_minor'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'pentatonic_major'
  | 'pentatonic_minor'
  | 'blues';

/** Supported rhythmic grid divisions used by note quantization. */
export type QuantizeGrid = '1/4' | '1/8' | '1/16' | '1/32' | '1/8T' | '1/16T';

/** Playback ordering modes for the built-in arpeggiator. */
export type ArpMode = 'up' | 'down' | 'up-down' | 'down-up' | 'random' | 'chord';

/** Step rate divisions for the arpeggiator (quarter notes down to 1/16 triplets). */
export type ArpRate = '1/4' | '1/8' | '1/16' | '1/32' | '1/8T' | '1/16T';

/** Number of octaves spanned when expanding held notes in the arpeggiator. */
export type ArpOctaves = 1 | 2 | 3 | 4;

/** A single MIDI note event expressed in musical PPQ (quarter-note) time. */
export interface MidiNote {
  id: number;
  pitch: number; // MIDI note number (0–127, where 60 = Middle C / C4)
  startPpq: number; // Onset position in quarter notes from sequence start
  durationPpq: number; // Note length in quarter notes
  velocity: number; // Normalized note velocity (0.0–1.0, mapped to 0–127 on export)
  channel: number; // 1-based MIDI channel (1–16)
  locked?: boolean; // When true, preserved across pattern regeneration
}

/** Complete editable MIDI clip/sequence loaded into the piano roll. */
export interface MidiSequence {
  name: string;
  pack?: string; // Optional factory pack name for grouping built-in grooves
  bpm: number;
  timeSigNumerator: number;
  timeSigDenominator: number;
  totalLengthPpq: number;
  notes: MidiNote[];
}

/** Output of the Krumhansl-Kessler tonal key detection algorithm. */
export interface KeyResult {
  rootPitch: number; // Pitch class 0–11 (0 = C, 1 = C#, ..., 11 = B)
  isMinor: boolean;
  confidence: number; // Heuristic confidence score in [0.0, 1.0]
  keyName: string; // Human-readable label, e.g. "A Minor" or "Eb Major"
  pitchClassWeights: number[]; // 12-element histogram of duration*velocity per pitch class
  correlation: number; // Winning Pearson correlation coefficient in [-1, 1]
}

/** Real-time playback, scale, quantize, loop, and arpeggiator parameters synced with C++/WebAudio. */
export interface PluginParameters {
  transpose: number; // Real-time pitch offset in semitones (-24 to +24)
  speedMultiplier: number; // Playback speed ratio (0.25x to 4.0x)
  velocityScale: number; // Real-time velocity multiplier (0.0 to 2.0)
  velocityOffset: number; // Real-time additive velocity offset in MIDI units (-64 to +64)
  syncMode: 'daw' | 'audition'; // 'daw' follows host transport; 'audition' runs independently
  loop: boolean; // Whether playback wraps between loopStartPpq and loopEndPpq
  loopStartPpq?: number; // A loop locator in PPQ (default 0)
  loopEndPpq?: number | null; // B loop locator in PPQ (null = full sequence length)
  targetKeyRoot: number; // Target tonic pitch class (0–11) for one-click key matching
  targetKeyIsMinor: boolean;
  targetScaleType: ScaleType;
  projectKeyRoot: number;
  projectScaleType: ScaleType;
  scaleRoot: number; // Active scale tonic (0 = C, 1 = C#, ..., 11 = B)
  scaleType: ScaleType;
  scaleLock: boolean; // Dim out-of-scale rows & snap dragged/drawn notes into the active scale
  quantizeGrid: QuantizeGrid;
  quantizeStrength?: number; // Quantize pull strength percentage (10–100%)
  // Arpeggiator Parameters
  arpEnabled: boolean;
  arpMode: ArpMode;
  arpRate: ArpRate;
  arpOctaves: ArpOctaves;
  arpGate: number; // Gate length fraction of each arp step (0.1–1.0, default 0.75)
}

/** A chord span detected over a time slice of the active sequence for the piano-roll chord lane. */
export interface DetectedChord {
  startPpq: number;
  endPpq: number;
  label: string; // Formatted chord symbol, e.g. "Cmaj7", "Am", "F/C"
  rootPitchClass: number; // Chord root pitch class (0–11)
}

/** Persisted per-file metadata stored in browser localStorage (favourites, custom tags, cached key/BPM). */
export interface LibraryFileMeta {
  favorite?: boolean;
  tags?: string[];
  detectedKey?: string;
  detectedRoot?: number;
  detectedIsMinor?: boolean;
  bpm?: number;
}

/** Lightweight index record for a discovered MIDI file in either browser or native JUCE library scans. */
export interface ScannedMidiFile {
  name: string;
  relativePath: string;
  file?: File; // Present in browser FileList / drag-drop scans
  nativePath?: string; // Present in native JUCE Finder scans (read on demand by C++)
  sizeBytes: number;
  notesCount?: number;
  bpm?: number;
}

/** Entry displayed in the in-app C++ / JUCE Source Explorer and packaged into the downloadable ZIP. */
export interface CodeFileEntry {
  filename: string;
  path: string;
  language: string;
  category: 'Configuration' | 'Processor DSP' | 'Analysis DSP' | 'GUI Canvas' | 'Export / I/O' | 'Documentation' | 'Install Script';
  description: string;
  content: string;
}
