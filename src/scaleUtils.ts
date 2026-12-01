/**
 * @file scaleUtils.ts
 * @description Musical scale bitmask lookups, pitch snapping, diatonic harmonization,
 * velocity heatmap coloring, and velocity/timing humanization helpers.
 */

import { ScaleType, QuantizeGrid, MidiNote } from './types';

/** Semitone interval formulas (relative to root = 0) for each supported musical scale. */
export const SCALE_DEFINITIONS: Record<ScaleType, { name: string; intervals: number[] }> = {
  chromatic: {
    name: 'Chromatic',
    intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  },
  major: {
    name: 'Major (Ionian)',
    intervals: [0, 2, 4, 5, 7, 9, 11],
  },
  minor: {
    name: 'Natural Minor (Aeolian)',
    intervals: [0, 2, 3, 5, 7, 8, 10],
  },
  harmonic_minor: {
    name: 'Harmonic Minor',
    intervals: [0, 2, 3, 5, 7, 8, 11],
  },
  melodic_minor: {
    name: 'Melodic Minor',
    intervals: [0, 2, 3, 5, 7, 9, 11],
  },
  dorian: {
    name: 'Dorian',
    intervals: [0, 2, 3, 5, 7, 9, 10],
  },
  phrygian: {
    name: 'Phrygian',
    intervals: [0, 1, 3, 5, 7, 8, 10],
  },
  lydian: {
    name: 'Lydian',
    intervals: [0, 2, 4, 6, 7, 9, 11],
  },
  mixolydian: {
    name: 'Mixolydian',
    intervals: [0, 2, 4, 5, 7, 9, 10],
  },
  pentatonic_major: {
    name: 'Pentatonic Major',
    intervals: [0, 2, 4, 7, 9],
  },
  pentatonic_minor: {
    name: 'Pentatonic Minor',
    intervals: [0, 3, 5, 7, 10],
  },
  blues: {
    name: 'Blues',
    intervals: [0, 3, 5, 6, 7, 10],
  },
};

/** Rhythmic grid step sizes expressed in PPQ (quarter notes). */
export const QUANTIZE_GRID_DIVISIONS: Record<QuantizeGrid, { name: string; ppq: number }> = {
  '1/4': { name: '1/4 Note', ppq: 1.0 },
  '1/8': { name: '1/8 Note', ppq: 0.5 },
  '1/16': { name: '1/16 Note', ppq: 0.25 },
  '1/32': { name: '1/32 Note', ppq: 0.125 },
  '1/8T': { name: '1/8 Triplet', ppq: 1.0 / 3.0 },
  '1/16T': { name: '1/16 Triplet', ppq: 1.0 / 6.0 },
};

/** Precomputed 12-bit scale bitmasks (bit i set iff semitone i is in the C-rooted scale) for zero-allocation checks. */
const SCALE_BASE_MASKS: Record<ScaleType, number> = (() => {
  const masks = {} as Record<ScaleType, number>;
  (Object.keys(SCALE_DEFINITIONS) as ScaleType[]).forEach((key) => {
    let mask = 0;
    for (const iv of SCALE_DEFINITIONS[key].intervals) {
      mask |= 1 << (iv % 12);
    }
    masks[key] = mask;
  });
  return masks;
})();

/**
 * Circularly rotates a scale's 12-bit pitch-class mask to the requested tonic root (0–11).
 */
function getRotatedScaleMask(root: number, scaleType: ScaleType): number {
  const baseMask = SCALE_BASE_MASKS[scaleType] ?? 0xfff;
  const r = ((root % 12) + 12) % 12;
  return r === 0 ? baseMask : ((baseMask << r) | (baseMask >>> (12 - r))) & 0xfff;
}

/**
 * Returns the set of pitch classes (0–11) belonging to the given root and scale type.
 */
export function getScalePitchClasses(root: number, scaleType: ScaleType): Set<number> {
  const mask = getRotatedScaleMask(root, scaleType);
  const set = new Set<number>();
  for (let pc = 0; pc < 12; pc++) {
    if ((mask & (1 << pc)) !== 0) set.add(pc);
  }
  return set;
}

/**
 * Checks in O(1) with zero heap allocations whether a MIDI pitch belongs to the given scale.
 */
export function isPitchInScale(pitch: number, root: number, scaleType: ScaleType): boolean {
  if (scaleType === 'chromatic') return true;
  const pc = ((pitch % 12) + 12) % 12;
  return (getRotatedScaleMask(root, scaleType) & (1 << pc)) !== 0;
}

/**
 * Snaps an arbitrary MIDI pitch (0–127) to the nearest pitch inside the given scale,
 * breaking equidistant ties downward first.
 */
export function snapPitchToScale(pitch: number, root: number, scaleType: ScaleType): number {
  if (scaleType === 'chromatic') return pitch;
  const mask = getRotatedScaleMask(root, scaleType);
  const pc = ((pitch % 12) + 12) % 12;

  if ((mask & (1 << pc)) !== 0) return pitch;

  // Search closest pitch classes down then up (max distance to any scale tone is 6 semitones)
  for (let offset = 1; offset <= 6; offset++) {
    const downPitch = pitch - offset;
    if (downPitch >= 0 && (mask & (1 << (((downPitch % 12) + 12) % 12))) !== 0) {
      return downPitch;
    }
    const upPitch = pitch + offset;
    if (upPitch <= 127 && (mask & (1 << (((upPitch % 12) + 12) % 12))) !== 0) {
      return upPitch;
    }
  }

  return pitch;
}

/**
 * Applies `transform` to every selected note, or to all notes when `selectedIds` is empty.
 * Unselected notes retain their original object references.
 */
function mapTargetNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  transform: (note: MidiNote) => MidiNote
): MidiNote[] {
  const targetAll = selectedIds.size === 0;
  return notes.map((note) => (targetAll || selectedIds.has(note.id) ? transform(note) : note));
}

/** Supported interval shifts for diatonic/chromatic note harmonization. */
export type HarmonizeInterval =
  | '+3rd'
  | '-3rd'
  | '+5th'
  | '-5th'
  | '+8ve'
  | '-8ve'
  | '+12'
  | '-12';

/**
 * Harmonises notes by shifting them by musical thirds, fifths, or octaves,
 * intelligently conforming to the current scale if not chromatic.
 */
export function harmonizeNotes(
  notes: MidiNote[],
  selectedIds: Set<number>,
  interval: HarmonizeInterval,
  scaleRoot: number,
  scaleType: ScaleType
): MidiNote[] {
  const isScaleActive = scaleType !== 'chromatic';
  const intervals = isScaleActive ? (SCALE_DEFINITIONS[scaleType]?.intervals || [0]) : [];

  let degreeShift = 0;
  let semitoneFallback = 0;

  switch (interval) {
    case '+3rd':
      degreeShift = 2;
      semitoneFallback = 4;
      break;
    case '-3rd':
      degreeShift = -2;
      semitoneFallback = -3;
      break;
    case '+5th':
      degreeShift = 4;
      semitoneFallback = 7;
      break;
    case '-5th':
      degreeShift = -4;
      semitoneFallback = -7;
      break;
    case '+8ve':
    case '+12':
      degreeShift = 7;
      semitoneFallback = 12;
      break;
    case '-8ve':
    case '-12':
      degreeShift = -7;
      semitoneFallback = -12;
      break;
  }

  return mapTargetNotes(notes, selectedIds, (note) => {
    let targetPitch = note.pitch + semitoneFallback;

    if (isScaleActive && intervals.length > 0) {
      const basePitch = snapPitchToScale(note.pitch, scaleRoot, scaleType);
      const octave = Math.floor(basePitch / 12);
      const pitchClass = ((basePitch % 12) + 12) % 12;

      let degreeIdx = 0;
      let bestDiff = 99;
      for (let d = 0; d < intervals.length; d++) {
        const degClass = (scaleRoot + intervals[d]) % 12;
        const diff = Math.abs(pitchClass - degClass);
        if (diff < bestDiff) {
          bestDiff = diff;
          degreeIdx = d;
        }
      }

      const targetDegreeIdx = degreeIdx + degreeShift;
      const octShift = Math.floor(targetDegreeIdx / intervals.length);
      const wrappedDegree = ((targetDegreeIdx % intervals.length) + intervals.length) % intervals.length;
      const harmonizedPitchClass = (scaleRoot + intervals[wrappedDegree]) % 12;
      targetPitch = (octave + octShift) * 12 + harmonizedPitchClass;

      if (interval === '+8ve' || interval === '+12') {
        if (targetPitch <= note.pitch) targetPitch += 12;
      } else if (interval === '-8ve' || interval === '-12') {
        if (targetPitch >= note.pitch) targetPitch -= 12;
      } else if (interval.startsWith('+') && targetPitch <= note.pitch) {
        targetPitch += 12;
      } else if (interval.startsWith('-') && targetPitch >= note.pitch) {
        targetPitch -= 12;
      }
    }

    return {
      ...note,
      pitch: Math.min(127, Math.max(0, targetPitch)),
    };
  });
}

/**
 * Returns color string representing note velocity:
 * Light green for lowest velocity (0.01 - 0.25)
 * Transitioning through yellow / amber (0.5)
 * To vivid red for highest velocity (0.9 - 1.0)
 */
export function getVelocityColor(velocity: number): { base: string; border: string; highlight: string; isLight: boolean } {
  const v = Math.max(0.0, Math.min(1.0, velocity));

  let r = 0;
  let g = 0;
  let b = 0;

  if (v < 0.5) {
    const t = v / 0.5;
    r = Math.round(134 + t * (250 - 134));
    g = Math.round(239 + t * (204 - 239));
    b = Math.round(172 + t * (21 - 172));
  } else {
    const t = (v - 0.5) / 0.5;
    r = Math.round(250 + t * (239 - 250));
    g = Math.round(204 + t * (68 - 204));
    b = Math.round(21 + t * (68 - 21));
  }

  const brightness = r * 0.299 + g * 0.587 + b * 0.114;
  return {
    base: `rgb(${r}, ${g}, ${b})`,
    border: `rgb(${Math.max(0, r - 40)}, ${Math.max(0, g - 40)}, ${Math.max(0, b - 40)})`,
    highlight: 'rgba(255, 255, 255, 0.55)',
    isLight: brightness > 155,
  };
}

/**
 * Humanizes velocities by adding random delta within [-range, +range]
 */
export function humanizeNotesVelocity(
  notes: MidiNote[],
  selectedIds: Set<number>,
  range: number
): MidiNote[] {
  const scale = range / 127.0;
  return mapTargetNotes(notes, selectedIds, (note) => {
    const delta = (Math.random() * 2 - 1) * scale;
    const newVel = Math.min(1.0, Math.max(0.08, note.velocity + delta));
    return { ...note, velocity: Number(newVel.toFixed(3)) };
  });
}

/**
 * Randomizes velocities for notes strictly within a custom min/max window
 */
export function randomizeNotesVelocityRange(
  notes: MidiNote[],
  selectedIds: Set<number>,
  minVelocity: number,
  maxVelocity: number
): MidiNote[] {
  const minV = Math.min(minVelocity, maxVelocity);
  const span = Math.max(minVelocity, maxVelocity) - minV;

  return mapTargetNotes(notes, selectedIds, (note) => {
    const randomVel = minV + Math.random() * span;
    return { ...note, velocity: Number(randomVel.toFixed(3)) };
  });
}

/**
 * Humanizes timing with subtle micro-timing offsets
 */
export function humanizeNotesTiming(
  notes: MidiNote[],
  selectedIds: Set<number>,
  maxDeltaTicksPpq = 0.03
): MidiNote[] {
  return mapTargetNotes(notes, selectedIds, (note) => {
    const delta = (Math.random() * 2 - 1) * maxDeltaTicksPpq;
    const newStart = Math.max(0, note.startPpq + delta);
    return { ...note, startPpq: Number(newStart.toFixed(4)) };
  });
}
