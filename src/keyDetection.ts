/**
 * @file keyDetection.ts
 * @description Musical key detection using the Krumhansl-Kessler tonal hierarchy profiles
 * and Pearson correlation, plus enharmonic note/key naming and shortest-path transposition math.
 */

import { KeyResult, MidiNote } from './types';

// Standard Krumhansl-Kessler probe-tone ratings for Major and Minor keys (indexed 0 = tonic .. 11 = major 7th)
const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Precomputed profile means and L2 norms so correlation avoids redundant per-call math
const MEAN_MAJOR = KRUMHANSL_MAJOR.reduce((a, b) => a + b, 0) / 12;
const MEAN_MINOR = KRUMHANSL_MINOR.reduce((a, b) => a + b, 0) / 12;
const NORM_MAJOR = Math.sqrt(KRUMHANSL_MAJOR.reduce((acc, v) => acc + (v - MEAN_MAJOR) ** 2, 0));
const NORM_MINOR = Math.sqrt(KRUMHANSL_MINOR.reduce((acc, v) => acc + (v - MEAN_MINOR) ** 2, 0));

const SHARP_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// Bitmasks of tonic pitch classes that conventionally spell accidentals with flats (Db=1, Eb=3, F=5, Ab=8, Bb=10)
const MAJOR_FLAT_MASK = (1 << 1) | (1 << 3) | (1 << 5) | (1 << 8) | (1 << 10);
const MINOR_FLAT_MASK = (1 << 1) | (1 << 3) | (1 << 8) | (1 << 10);

/**
 * Returns true if the given key tonic conventionally uses flat spellings (e.g., F Major, Eb Minor)
 * rather than sharps. Shared by key naming, chord labeling, and piano-roll keyboard labels.
 */
export function prefersFlatsForRoot(rootPitch: number, isMinor = false): boolean {
  const pc = ((rootPitch % 12) + 12) % 12;
  return (((isMinor ? MINOR_FLAT_MASK : MAJOR_FLAT_MASK) & (1 << pc)) !== 0);
}

/**
 * Maps a pitch class (0–11, or any MIDI pitch) to its letter name using either sharp or flat spelling.
 */
export function getNoteName(pitchClass: number, useFlats = false): string {
  const idx = ((pitchClass % 12) + 12) % 12;
  return useFlats ? FLAT_NOTE_NAMES[idx] : SHARP_NOTE_NAMES[idx];
}

/**
 * Formats a tonic pitch class and mode into a standard musical key name (e.g. "C Minor", "F# Major").
 */
export function getKeyName(rootPitch: number, isMinor: boolean): string {
  return `${getNoteName(rootPitch, prefersFlatsForRoot(rootPitch, isMinor))} ${isMinor ? 'Minor' : 'Major'}`;
}

/**
 * Computes the Pearson correlation coefficient between two 12-element pitch-class distributions.
 */
export function computePearsonCorrelation(x: number[], y: number[]): number {
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < 12; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / 12;
  const meanY = sumY / 12;

  let num = 0;
  let denX = 0;
  let denY = 0;

  for (let i = 0; i < 12; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const den = Math.sqrt(denX * denY);
  if (den <= 1e-7) return 0;
  return num / den;
}

/**
 * Estimates the musical key of a MIDI note list by building a duration- and velocity-weighted
 * 12-bin pitch-class histogram and correlating it against all 24 Major/Minor tonal profiles.
 */
export function analyzeKeyFromNotes(notes: MidiNote[]): KeyResult {
  const weights = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const pc = ((n.pitch % 12) + 12) % 12;
    weights[pc] += Math.max(0.1, n.durationPpq) * (n.velocity > 0 ? n.velocity : 0.8);
  }

  return analyzePitchClassWeights(weights);
}

/**
 * Evaluates all 24 candidate keys (12 roots × Major/Minor) against a 12-element pitch-class
 * weight histogram without allocating rotated profile arrays, returning the highest-correlating key
 * and a confidence score derived from both peak correlation and separation from the runner-up.
 */
export function analyzePitchClassWeights(weights: number[]): KeyResult {
  let totalSum = 0;
  for (let i = 0; i < 12; i++) totalSum += weights[i];

  if (totalSum <= 0.0001) {
    return {
      rootPitch: 0,
      isMinor: false,
      confidence: 0,
      keyName: 'Undetected (C Major)',
      pitchClassWeights: weights,
      correlation: 0,
    };
  }

  const meanW = totalSum / 12;
  let sumSqW = 0;
  for (let i = 0; i < 12; i++) {
    const d = weights[i] - meanW;
    sumSqW += d * d;
  }
  const normW = Math.sqrt(sumSqW);

  let bestR = -2;
  let secondR = -2;
  let bestRoot = 0;
  let bestIsMinor = false;

  const evalCandidate = (root: number, isMinor: boolean, r: number) => {
    if (r > bestR) {
      secondR = bestR;
      bestR = r;
      bestRoot = root;
      bestIsMinor = isMinor;
    } else if (r > secondR) {
      secondR = r;
    }
  };

  if (normW > 1e-7) {
    const denomMaj = normW * NORM_MAJOR;
    const denomMin = normW * NORM_MINOR;

    for (let root = 0; root < 12; root++) {
      let numMaj = 0;
      let numMin = 0;
      for (let i = 0; i < 12; i++) {
        const dw = weights[i] - meanW;
        // Index into the unrotated profile by circularly shifting (i - root) mod 12
        const idx = i >= root ? i - root : i - root + 12;
        numMaj += dw * (KRUMHANSL_MAJOR[idx] - MEAN_MAJOR);
        numMin += dw * (KRUMHANSL_MINOR[idx] - MEAN_MINOR);
      }
      evalCandidate(root, false, numMaj / denomMaj);
      evalCandidate(root, true, numMin / denomMin);
    }
  } else {
    bestR = 0;
    secondR = 0;
  }

  // Blend absolute correlation strength with margin over the 2nd-best key into [0.05, 0.99]
  const separation = Math.max(0, bestR - secondR);
  const normCorr = Math.min(1, Math.max(0, (bestR + 1) * 0.5));
  const confidence = Math.min(0.99, Math.max(0.05, normCorr * 0.6 + separation * 2 * 0.4));

  return {
    rootPitch: bestRoot,
    isMinor: bestIsMinor,
    confidence,
    keyName: getKeyName(bestRoot, bestIsMinor),
    pitchClassWeights: weights,
    correlation: bestR,
  };
}

/**
 * Computes the shortest signed semitone transposition in [-5, +6] needed to move
 * from `detectedRoot` to `targetRoot`.
 */
export function calculateSemitoneOffsetToTarget(detectedRoot: number, targetRoot: number): number {
  let diff = (targetRoot - detectedRoot) % 12;
  if (diff < 0) diff += 12;
  if (diff > 6) diff -= 12;
  return diff;
}
