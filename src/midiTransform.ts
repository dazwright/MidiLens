/**
 * @file midiTransform.ts
 * @description Musical MIDI transformation toolkit organized into three sections:
 * 1. Rhythm, Timing & Groove (strength-based quantize, swing, legato/overlap fix, staccato, strum, stretch/compress)
 * 2. Pitch, Chords & Composition (12-bit bitmask chord recognition, chord inversions, Drop-2, open voicing, retrograde, mirror, rotate, bass/topline extraction)
 * 3. Library Filename Metadata Hints (fast regex inference of BPM & musical key from filenames/paths)
 */

import { MidiNote, MidiSequence, QuantizeGrid, ScaleType, DetectedChord } from './types';
import { QUANTIZE_GRID_DIVISIONS, snapPitchToScale } from './scaleUtils';
import { getNoteName, prefersFlatsForRoot } from './keyDetection';

/** Returns a predicate matching selected note IDs, or every note when the selection is empty. */
function getTargetNoteFilter(selectedIds: Set<number>): (n: MidiNote) => boolean {
  if (selectedIds.size > 0) {
    return (n) => selectedIds.has(n.id);
  }
  return () => true;
}

/** Returns either the selected subset of notes or the full `notes` array when nothing is selected. */
function getTargetNotes(notes: MidiNote[], selectedIds: Set<number>): MidiNote[] {
  return selectedIds.size > 0 ? notes.filter((n) => selectedIds.has(n.id)) : notes;
}

/** Rounds a PPQ timestamp/duration to 4 decimal places and clamps negative values to 0. */
function roundPpq(v: number): number {
  return Math.max(0, Math.round(v * 10000) / 10000);
}

/**
 * Group target notes into simultaneous onset clusters (chords / flams within epsilon PPQ).
 */
function clusterNotesByOnset(targetNotes: MidiNote[], epsilonPpq = 0.06): MidiNote[][] {
  if (targetNotes.length === 0) return [];
  const sorted = [...targetNotes].sort((a, b) => a.startPpq - b.startPpq || a.pitch - b.pitch);
  const clusters: MidiNote[][] = [];
  let current: MidiNote[] = [sorted[0]];
  let anchorStart = sorted[0].startPpq;

  for (let i = 1; i < sorted.length; i++) {
    const n = sorted[i];
    if (Math.abs(n.startPpq - anchorStart) <= epsilonPpq) {
      current.push(n);
    } else {
      clusters.push(current);
      current = [n];
      anchorStart = n.startPpq;
    }
  }
  clusters.push(current);
  return clusters;
}

// ============================================================================
// 1. RHYTHM, TIMING & GROOVE
// ============================================================================

/**
 * Quantise note start times (and optionally duration at 100%) toward the grid by strength (0-100%).
 */
export function quantizeNotesWithStrength(
  notes: MidiNote[],
  selectedIds: Set<number>,
  grid: QuantizeGrid,
  strengthPercent: number
): MidiNote[] {
  const isTarget = getTargetNoteFilter(selectedIds);
  const division = QUANTIZE_GRID_DIVISIONS[grid].ppq;
  const strength = Math.min(1, Math.max(0, strengthPercent / 100));

  return notes.map((n) => {
    if (!isTarget(n)) return n;
    const snappedStart = Math.round(n.startPpq / division) * division;
    const newStart = roundPpq(n.startPpq + (snappedStart - n.startPpq) * strength);

    let newDur = n.durationPpq;
    if (strength >= 0.99) {
      const snappedDur = Math.max(division, Math.round(n.durationPpq / division) * division);
      newDur = Math.max(0.0625, roundPpq(snappedDur));
    }

    return {
      ...n,
      startPpq: newStart,
      durationPpq: newDur,
    };
  });
}

/**
 * Apply Swing / Shuffle (%) to off-beat 1/8th or 1/16th subdivisions.
 * 0% = straight, 50% = triplet shuffle, 100% = dotted groove.
 */
export function applySwingToNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  swingGrid: '1/8' | '1/16',
  swingPercent: number
): MidiNote[] {
  const isTarget = getTargetNoteFilter(selectedIds);
  const step = swingGrid === '1/8' ? 0.5 : 0.25;
  const pair = step * 2;
  const clampedSwing = Math.min(100, Math.max(0, swingPercent)) / 100;
  const delayPpq = clampedSwing <= 0.5
    ? (clampedSwing / 0.5) * (step / 3)
    : (step / 3) + ((clampedSwing - 0.5) / 0.5) * (step / 2 - step / 3);

  return notes.map((n) => {
    if (!isTarget(n)) return n;
    const pairIdx = Math.floor(n.startPpq / pair);
    const offsetInPair = n.startPpq - pairIdx * pair;
    if (offsetInPair >= step * 0.5 && offsetInPair <= step * 1.65) {
      const baseOffbeat = pairIdx * pair + step;
      return {
        ...n,
        startPpq: roundPpq(baseOffbeat + delayPpq),
      };
    }
    return n;
  });
}

/**
 * Legato & Overlap Fix:
 * Extends or trims each note/chord cleanly so it touches the next note onset without gaps or overlaps.
 */
export function applyLegatoAndFixOverlaps(
  notes: MidiNote[],
  selectedIds: Set<number>,
  totalLengthPpq: number
): MidiNote[] {
  const targetNotes = getTargetNotes(notes, selectedIds);
  if (targetNotes.length === 0) return notes;

  const clusters = clusterNotesByOnset(targetNotes, 0.04);
  const nextStartById = new Map<number, number>();

  for (let i = 0; i < clusters.length; i++) {
    const cluster = clusters[i];
    const nextClusterStart =
      i + 1 < clusters.length
        ? clusters[i + 1][0].startPpq
        : Math.max(totalLengthPpq, cluster[0].startPpq + 0.25);

    for (const n of cluster) {
      const targetEnd = Math.max(n.startPpq + 0.0625, nextClusterStart);
      nextStartById.set(n.id, roundPpq(targetEnd - n.startPpq));
    }
  }

  return notes.map((n) =>
    nextStartById.has(n.id) ? { ...n, durationPpq: nextStartById.get(n.id)! } : n
  );
}

/**
 * Staccato: Shortens note durations by percentage factor (e.g. 0.5 = 50% length).
 */
export function applyStaccatoToNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  factor = 0.5
): MidiNote[] {
  const isTarget = getTargetNoteFilter(selectedIds);
  const clampedFactor = Math.min(0.95, Math.max(0.1, factor));
  return notes.map((n) => {
    if (!isTarget(n)) return n;
    return {
      ...n,
      durationPpq: Math.max(0.0625, roundPpq(n.durationPpq * clampedFactor)),
    };
  });
}

/**
 * Strum / Flam: Offsets simultaneous chord notes slightly in milliseconds (up or down).
 */
export function applyStrumToNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  direction: 'up' | 'down',
  strumMs: number,
  bpm: number
): MidiNote[] {
  const targetNotes = getTargetNotes(notes, selectedIds);
  if (targetNotes.length < 2) return notes;

  const clusters = clusterNotesByOnset(targetNotes, 0.08);
  const totalSpreadPpq = Math.max(0.002, (Math.max(1, strumMs) / 1000) * (Math.max(20, bpm) / 60));
  const updates = new Map<number, { startPpq: number; durationPpq: number }>();

  for (const cluster of clusters) {
    if (cluster.length < 2) continue;
    let baseStart = cluster[0].startPpq;
    let maxEnd = cluster[0].startPpq + cluster[0].durationPpq;
    for (let i = 1; i < cluster.length; i++) {
      const n = cluster[i];
      if (n.startPpq < baseStart) baseStart = n.startPpq;
      const end = n.startPpq + n.durationPpq;
      if (end > maxEnd) maxEnd = end;
    }

    const ordered = [...cluster].sort((a, b) =>
      direction === 'up' ? a.pitch - b.pitch : b.pitch - a.pitch
    );

    ordered.forEach((n, idx) => {
      const frac = idx / (ordered.length - 1);
      const offsetPpq = frac * totalSpreadPpq;
      const newStart = roundPpq(baseStart + offsetPpq);
      const origEnd = Math.max(newStart + 0.08, Math.min(maxEnd, n.startPpq + n.durationPpq));
      updates.set(n.id, {
        startPpq: newStart,
        durationPpq: Math.max(0.0625, roundPpq(origEnd - newStart)),
      });
    });
  }

  return notes.map((n) => {
    const upd = updates.get(n.id);
    return upd ? { ...n, startPpq: upd.startPpq, durationPpq: upd.durationPpq } : n;
  });
}

/**
 * Destructive Half/Double Speed Stretch/Compress:
 * factor = 0.5 -> 2x faster (compress notes & loop length to half)
 * factor = 2.0 -> 0.5x slower (stretch notes & loop length to double)
 */
export function scaleSequenceTimingDestructive(
  sequence: MidiSequence,
  factor: 0.5 | 2.0
): MidiSequence {
  const newLength = Math.max(2, roundPpq(sequence.totalLengthPpq * factor));
  const scaledNotes = sequence.notes.map((n) => ({
    ...n,
    startPpq: roundPpq(n.startPpq * factor),
    durationPpq: Math.max(0.0625, roundPpq(n.durationPpq * factor)),
  }));
  return {
    ...sequence,
    totalLengthPpq: newLength,
    notes: scaledNotes,
  };
}

// ============================================================================
// 2. PITCH, CHORDS & COMPOSITION
// ============================================================================

/** Bitmask-compiled chord template used for zero-allocation chord matching. */
interface CompiledChordTemplate {
  suffix: string;
  mask: number; // 12-bit pitch-class mask relative to root = bit 0
  toneCount: number;
  minRequired: number;
  priority: number;
}

/** Lookup table of set-bit counts (Hamming weight) for all 12-bit integers [0..4095]. */
const POPCOUNT_12 = new Uint8Array(4096);
for (let m = 0; m < 4096; m++) {
  let c = 0;
  let x = m;
  while (x !== 0) {
    x &= x - 1;
    c++;
  }
  POPCOUNT_12[m] = c;
}

const RAW_CHORD_TEMPLATES: { suffix: string; intervals: number[]; priority: number }[] = [
  { suffix: '', intervals: [0, 4, 7], priority: 10 },
  { suffix: 'm', intervals: [0, 3, 7], priority: 10 },
  { suffix: 'm7', intervals: [0, 3, 7, 10], priority: 9 },
  { suffix: 'maj7', intervals: [0, 4, 7, 11], priority: 9 },
  { suffix: '7', intervals: [0, 4, 7, 10], priority: 9 },
  { suffix: 'm9', intervals: [0, 2, 3, 7, 10], priority: 8 },
  { suffix: 'maj9', intervals: [0, 2, 4, 7, 11], priority: 8 },
  { suffix: '9', intervals: [0, 2, 4, 7, 10], priority: 8 },
  { suffix: 'sus2', intervals: [0, 2, 7], priority: 7 },
  { suffix: 'sus4', intervals: [0, 5, 7], priority: 7 },
  { suffix: '7sus4', intervals: [0, 5, 7, 10], priority: 7 },
  { suffix: 'add9', intervals: [0, 2, 4, 7], priority: 7 },
  { suffix: 'm(add9)', intervals: [0, 2, 3, 7], priority: 7 },
  { suffix: '6', intervals: [0, 4, 7, 9], priority: 6 },
  { suffix: 'm6', intervals: [0, 3, 7, 9], priority: 6 },
  { suffix: 'dim', intervals: [0, 3, 6], priority: 6 },
  { suffix: 'dim7', intervals: [0, 3, 6, 9], priority: 6 },
  { suffix: 'm7b5', intervals: [0, 3, 6, 10], priority: 6 },
  { suffix: 'aug', intervals: [0, 4, 8], priority: 5 },
  { suffix: 'mMaj7', intervals: [0, 3, 7, 11], priority: 5 },
  { suffix: '5', intervals: [0, 7], priority: 4 },
];

const CHORD_TEMPLATES: CompiledChordTemplate[] = RAW_CHORD_TEMPLATES.map((tpl) => {
  let mask = 0;
  for (const iv of tpl.intervals) {
    mask |= 1 << (iv % 12);
  }
  const toneCount = tpl.intervals.length;
  return {
    suffix: tpl.suffix,
    mask,
    toneCount,
    minRequired: toneCount <= 3 ? toneCount : 3,
    priority: tpl.priority,
  };
});

/**
 * Identifies the best-fitting chord symbol (including slash-bass inversions, e.g. `Cmaj7/E`)
 * for a set of sounding MIDI pitches using 12-bit pitch-class masks and `POPCOUNT_12`.
 * Returns `null` when fewer than 2 distinct pitch classes are present or no template scores cleanly.
 */
export function identifyChordName(
  pitches: number[],
  useFlats: boolean
): { label: string; rootPitchClass: number } | null {
  if (pitches.length < 2) return null;

  let lowestPitch = pitches[0];
  let pcMask = 0;
  for (let i = 0; i < pitches.length; i++) {
    const p = pitches[i];
    if (p < lowestPitch) lowestPitch = p;
    pcMask |= 1 << (((p % 12) + 12) % 12);
  }

  const uniqueCount = POPCOUNT_12[pcMask];
  if (uniqueCount < 2) return null;

  const bassPc = ((lowestPitch % 12) + 12) % 12;

  let bestScore = -999;
  let bestRoot = bassPc;
  let bestSuffix = '';

  for (let rootPc = 0; rootPc < 12; rootPc++) {
    if ((pcMask & (1 << rootPc)) === 0) continue;

    // Rotate pcMask right by rootPc within 12 bits so rootPc lands at bit 0
    const relMask = rootPc === 0
      ? pcMask
      : ((pcMask >>> rootPc) | (pcMask << (12 - rootPc))) & 0xfff;

    const bassBonus = rootPc === bassPc ? 1.8 : 0;

    for (let t = 0; t < CHORD_TEMPLATES.length; t++) {
      const tpl = CHORD_TEMPLATES[t];
      const matched = POPCOUNT_12[relMask & tpl.mask];
      if (matched < tpl.minRequired) continue;

      const missing = tpl.toneCount - matched;
      const extra = uniqueCount - matched;
      const score = matched * 3.0 - missing * 2.2 - extra * 1.4 + bassBonus + tpl.priority * 0.1;

      if (score > bestScore) {
        bestScore = score;
        bestRoot = rootPc;
        bestSuffix = tpl.suffix;
      }
    }
  }

  if (bestScore < 4.0) return null;
  const rootName = getNoteName(bestRoot, useFlats);
  const bassSuffix =
    bestRoot !== bassPc && uniqueCount >= 3 ? `/${getNoteName(bassPc, useFlats)}` : '';
  return { label: `${rootName}${bestSuffix}${bassSuffix}`, rootPitchClass: bestRoot };
}

/**
 * Scan sequence beat-by-beat using a sorted sweep and return merged DetectedChord spans for the Piano Roll ruler.
 */
export function detectChordsInSequence(
  notes: MidiNote[],
  totalLengthPpq: number,
  _timeSigNumerator: number,
  timeSigDenominator: number,
  previewTranspose = 0,
  scaleRoot = 0
): DetectedChord[] {
  if (notes.length < 2 || totalLengthPpq <= 0) return [];

  const useFlats = prefersFlatsForRoot(scaleRoot, false);
  const beatPpq = 4 / Math.max(1, timeSigDenominator);
  const stepPpq = Math.max(0.5, beatPpq);

  // Sort once by startPpq so each beat slice only visits overlapping notes instead of scanning all notes
  const sorted = [...notes].sort((a, b) => a.startPpq - b.startPpq);
  const results: DetectedChord[] = [];
  const activeNotes: MidiNote[] = [];
  const scratchPitches: number[] = [];
  let cursor = 0;

  for (let pos = 0; pos < totalLengthPpq - 0.01; pos += stepPpq) {
    const sliceEnd = Math.min(totalLengthPpq, pos + stepPpq);
    const startCutoff = sliceEnd - 0.04;
    const endCutoff = pos + 0.04;

    while (cursor < sorted.length && sorted[cursor].startPpq < startCutoff) {
      if (sorted[cursor].startPpq + sorted[cursor].durationPpq > endCutoff) {
        activeNotes.push(sorted[cursor]);
      }
      cursor++;
    }

    // Prune notes that ended before this slice
    let writeIdx = 0;
    scratchPitches.length = 0;
    for (let i = 0; i < activeNotes.length; i++) {
      const n = activeNotes[i];
      if (n.startPpq + n.durationPpq > endCutoff) {
        activeNotes[writeIdx++] = n;
        scratchPitches.push(Math.min(127, Math.max(0, n.pitch + previewTranspose)));
      }
    }
    activeNotes.length = writeIdx;

    const detected = identifyChordName(scratchPitches, useFlats);
    if (!detected) continue;

    const prev = results[results.length - 1];
    if (prev && prev.label === detected.label && Math.abs(prev.endPpq - pos) < 0.05) {
      prev.endPpq = sliceEnd;
    } else {
      results.push({
        startPpq: pos,
        endPpq: sliceEnd,
        label: detected.label,
        rootPitchClass: detected.rootPitchClass,
      });
    }
  }

  return results;
}

/**
 * Chord Inversion Up / Down:
 * Moves lowest note +12st (up) or highest note -12st (down) for each chord cluster.
 */
export function invertChords(
  notes: MidiNote[],
  selectedIds: Set<number>,
  direction: 'up' | 'down'
): MidiNote[] {
  const clusters = clusterNotesByOnset(getTargetNotes(notes, selectedIds), 0.08);
  const pitchUpdates = new Map<number, number>();

  for (const cluster of clusters) {
    if (cluster.length < 2) continue;
    const sorted = [...cluster].sort((a, b) => a.pitch - b.pitch);
    if (direction === 'up') {
      const lowest = sorted[0];
      const targetPitch = lowest.pitch + 12;
      if (targetPitch <= 127) {
        pitchUpdates.set(lowest.id, targetPitch);
      }
    } else {
      const highest = sorted[sorted.length - 1];
      const targetPitch = highest.pitch - 12;
      if (targetPitch >= 0) {
        pitchUpdates.set(highest.id, targetPitch);
      }
    }
  }

  return notes.map((n) =>
    pitchUpdates.has(n.id) ? { ...n, pitch: pitchUpdates.get(n.id)! } : n
  );
}

/**
 * Drop-2 Voicing: Drops the 2nd highest note of 3+ note chords down by 1 octave (-12st).
 */
export function applyDrop2Voicing(notes: MidiNote[], selectedIds: Set<number>): MidiNote[] {
  const clusters = clusterNotesByOnset(getTargetNotes(notes, selectedIds), 0.08);
  const pitchUpdates = new Map<number, number>();

  for (const cluster of clusters) {
    if (cluster.length < 3) continue;
    const sorted = [...cluster].sort((a, b) => a.pitch - b.pitch);
    const secondHighest = sorted[sorted.length - 2];
    const dropped = secondHighest.pitch - 12;
    if (dropped >= 0) {
      pitchUpdates.set(secondHighest.id, dropped);
    }
  }

  return notes.map((n) =>
    pitchUpdates.has(n.id) ? { ...n, pitch: pitchUpdates.get(n.id)! } : n
  );
}

/**
 * Open Voicing Spread: Alternates inner voices / spreads tight chords across wider octaves.
 */
export function applyOpenVoicing(notes: MidiNote[], selectedIds: Set<number>): MidiNote[] {
  const clusters = clusterNotesByOnset(getTargetNotes(notes, selectedIds), 0.08);
  const pitchUpdates = new Map<number, number>();

  for (const cluster of clusters) {
    if (cluster.length < 3) continue;
    const sorted = [...cluster].sort((a, b) => a.pitch - b.pitch);
    const span = sorted[sorted.length - 1].pitch - sorted[0].pitch;
    if (span <= 14) {
      for (let i = 1; i < sorted.length; i += 2) {
        const up = sorted[i].pitch + 12;
        if (up <= 127) pitchUpdates.set(sorted[i].id, up);
      }
    } else {
      const bass = sorted[0].pitch;
      for (let i = 1; i < sorted.length; i++) {
        let p = sorted[i].pitch;
        while (p - bass > 14 && p - 12 > bass) {
          p -= 12;
        }
        pitchUpdates.set(sorted[i].id, p);
      }
    }
  }

  return notes.map((n) =>
    pitchUpdates.has(n.id) ? { ...n, pitch: pitchUpdates.get(n.id)! } : n
  );
}

/**
 * Reverse Pattern (Retrograde): Mirrors note positions horizontally across the active span.
 */
export function reversePatternNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  totalLengthPpq: number
): MidiNote[] {
  const targetNotes = getTargetNotes(notes, selectedIds);
  if (targetNotes.length === 0) return notes;

  let spanStart = 0;
  let spanEnd = totalLengthPpq;
  if (selectedIds.size > 0) {
    spanStart = targetNotes[0].startPpq;
    spanEnd = targetNotes[0].startPpq + targetNotes[0].durationPpq;
    for (let i = 1; i < targetNotes.length; i++) {
      const n = targetNotes[i];
      if (n.startPpq < spanStart) spanStart = n.startPpq;
      const end = n.startPpq + n.durationPpq;
      if (end > spanEnd) spanEnd = end;
    }
  }

  const isTarget = getTargetNoteFilter(selectedIds);
  return notes.map((n) => {
    if (!isTarget(n)) return n;
    const newStart = roundPpq(Math.max(0, spanStart + (spanEnd - (n.startPpq + n.durationPpq))));
    return { ...n, startPpq: newStart };
  });
}

/**
 * Mirror Pattern (Pitch Inversion): Flips notes vertically around center pitch (snapped to scale if scaleLock).
 */
export function mirrorPitchNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  scaleRoot: number,
  scaleType: ScaleType,
  scaleLock: boolean
): MidiNote[] {
  const targetNotes = getTargetNotes(notes, selectedIds);
  if (targetNotes.length === 0) return notes;

  let minP = targetNotes[0].pitch;
  let maxP = targetNotes[0].pitch;
  for (let i = 1; i < targetNotes.length; i++) {
    const p = targetNotes[i].pitch;
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  const centerPitch = (minP + maxP) / 2;
  const isTarget = getTargetNoteFilter(selectedIds);

  return notes.map((n) => {
    if (!isTarget(n)) return n;
    let mirrored = Math.min(127, Math.max(0, Math.round(centerPitch * 2 - n.pitch)));
    if (scaleLock && scaleType !== 'chromatic') {
      mirrored = snapPitchToScale(mirrored, scaleRoot, scaleType);
    }
    return { ...n, pitch: mirrored };
  });
}

/**
 * Shift / Rotate Pattern Left or Right by stepPpq (e.g. -0.25 or +0.25), wrapping inside totalLengthPpq.
 */
export function rotatePatternNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  stepPpq: number,
  totalLengthPpq: number
): MidiNote[] {
  const isTarget = getTargetNoteFilter(selectedIds);
  const len = Math.max(0.25, totalLengthPpq);

  return notes.map((n) => {
    if (!isTarget(n)) return n;
    const wrapped = (((n.startPpq + stepPpq) % len) + len) % len;
    return { ...n, startPpq: roundPpq(wrapped) };
  });
}

/**
 * Bass-Root or Topline Extraction:
 * Keeps only the lowest ('bass') or highest ('topline') note at each simultaneous onset cluster.
 */
export function extractLayerNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  mode: 'bass' | 'topline'
): MidiNote[] {
  const targetNotes = getTargetNotes(notes, selectedIds);
  if (targetNotes.length === 0) return notes;

  const clusters = clusterNotesByOnset(targetNotes, 0.08);
  const keptIds = new Set<number>();

  for (const cluster of clusters) {
    let chosen = cluster[0];
    for (let i = 1; i < cluster.length; i++) {
      if (mode === 'bass' ? cluster[i].pitch < chosen.pitch : cluster[i].pitch > chosen.pitch) {
        chosen = cluster[i];
      }
    }
    keptIds.add(chosen.id);
  }

  const isTarget = getTargetNoteFilter(selectedIds);
  return notes.filter((n) => !isTarget(n) || keptIds.has(n.id));
}

// ============================================================================
// 3. FILENAME KEY & BPM HINT PARSER FOR LIBRARY FILTERING
// ============================================================================

const NOTE_TOKEN_MAP: Record<string, number> = {
  c: 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
};

const BPM_SUFFIX_REGEX = /(?:^|[^0-9])([4-9][0-9]|1[0-9]{2}|2[0-4][0-9])\s*[_-]?\s*bpm\b/i;
const BPM_PREFIX_REGEX = /\bbpm\s*[_-]?\s*([4-9][0-9]|1[0-9]{2}|2[0-4][0-9])\b/i;
const KEY_TOKEN_REGEX = /(?:^|[\s_\-[(/])([A-G][#b]?)\s*(minor|min|m|major|maj)(?=$|[\s_\-\])/.,])/gi;

/**
 * Extracts optional BPM (40–250) and musical key hints (e.g. `124bpm`, `F#m`, `Cmaj`)
 * directly from a MIDI file's name and folder path without reading the file from disk.
 */
export function inferHintsFromFilename(
  name: string,
  relativePath = ''
): { bpm?: number; rootPitch?: number; isMinor?: boolean; keyLabel?: string } {
  const combined = `${relativePath} ${name}`;
  const out: { bpm?: number; rootPitch?: number; isMinor?: boolean; keyLabel?: string } = {};

  const bpmMatch = combined.match(BPM_SUFFIX_REGEX) || combined.match(BPM_PREFIX_REGEX);
  if (bpmMatch) {
    const val = parseInt(bpmMatch[1], 10);
    if (val >= 40 && val <= 250) out.bpm = val;
  }

  KEY_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = KEY_TOKEN_REGEX.exec(combined)) !== null) {
    const rootToken = match[1].toLowerCase();
    const qualToken = match[2].toLowerCase();
    if (rootToken in NOTE_TOKEN_MAP) {
      const rootPitch = NOTE_TOKEN_MAP[rootToken];
      const isMinor = qualToken === 'm' || qualToken.startsWith('min');
      out.rootPitch = rootPitch;
      out.isMinor = isMinor;
      out.keyLabel = `${getNoteName(rootPitch, prefersFlatsForRoot(rootPitch, false))} ${
        isMinor ? 'Minor' : 'Major'
      }`;
      break;
    }
  }

  return out;
}
