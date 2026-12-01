/**
 * @file audioEngine.ts
 * @description Built-in polyphonic WebAudio audition synthesizer and transport clock.
 *
 * Operating modes:
 * - Browser simulator: drives playback timing and synthesizes dual-oscillator audio locally.
 * - JUCE AU/VST3 plugin inside a DAW: suppresses WebAudio and forwards transport/audition
 *   commands to the C++ `MidiLensAudioProcessor` so the DAW instrument plays the MIDI.
 * - JUCE Standalone app: runs WebAudio for instant audible preview (toggleable via SYNTH ON/OFF)
 *   while still forwarding MIDI commands to C++ for external MIDI output routing.
 */

import { MidiNote, PluginParameters } from './types';
import { arpeggiateNotes } from './arpUtils';
import { isJuceNative, emitToJuce } from './juceBridge';

/** Polyphonic subtractive WebAudio synth & PPQ sequencer singleton. */
class AudioSynthesizerEngine {
  private ctx: AudioContext | null = null;
  private isPlaying = false;
  private currentPpq = 0;
  private sequenceLengthPpq = 16;
  private currentNotes: MidiNote[] = [];
  private effectiveNotes: MidiNote[] = [];
  private isEffectiveDirty = true;

  private params: PluginParameters = {
    transpose: 0,
    speedMultiplier: 1.0,
    velocityScale: 1.0,
    velocityOffset: 0,
    syncMode: 'audition',
    loop: true,
    loopStartPpq: 0,
    loopEndPpq: null,
    targetKeyRoot: 0,
    targetKeyIsMinor: false,
    targetScaleType: 'minor',
    projectKeyRoot: 0,
    projectScaleType: 'minor',
    scaleRoot: 0,
    scaleType: 'minor',
    scaleLock: true,
    quantizeGrid: '1/16',
    arpEnabled: false,
    arpMode: 'up',
    arpRate: '1/16',
    arpOctaves: 1,
    arpGate: 0.75,
  };

  private tempoBpm = 120;
  private animFrameId: number | null = null;
  private lastTimestamp = 0;
  private onPlayheadCallback: ((ppq: number) => void) | null = null;
  private onStateChangeCallback: ((playing: boolean) => void) | null = null;
  private onActivePitchesCallback: ((pitches: number[]) => void) | null = null;

  // Active sounding pitches reference counts (pitch -> count)
  private activePitchCounts: Map<number, number> = new Map();
  private static readonly MAX_POLYPHONY = 32;

  // Active oscillator voices to stop cleanly
  private activeVoices: Array<{
    noteId: number;
    pitch: number;
    timerId: ReturnType<typeof setTimeout> | null;
    stop: () => void;
  }> = [];

  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private analyserNode: AnalyserNode | null = null;

  // In DAW plugins (AU/VST3), C++ handles playback and WebAudio stays off.
  // In Standalone mode, WebAudio provides the built-in audition synth while C++ still receives MIDI commands.
  private suppressWebAudio = isJuceNative();
  private forwardToJuce = isJuceNative();
  private standaloneMuted = false;

  /**
   * Enables or disables local WebAudio synthesis based on whether the native JUCE build is
   * running as a Standalone app (`isStandalone = true`) vs. a DAW plugin (`false`).
   */
  public setStandaloneMode(isStandalone: boolean) {
    if (!isJuceNative()) {
      this.suppressWebAudio = false;
      return;
    }
    const nextSuppress = !isStandalone;
    if (this.suppressWebAudio === nextSuppress) return;

    this.suppressWebAudio = nextSuppress;
    if (nextSuppress) {
      this.killAllVoices();
      if (this.animFrameId !== null) {
        cancelAnimationFrame(this.animFrameId);
        this.animFrameId = null;
      }
    }
  }

  /**
   * Mutes or unmutes the built-in standalone audition synth (used when routing MIDI exclusively
   * to external hardware/software synths).
   */
  public setStandaloneMuted(muted: boolean) {
    this.standaloneMuted = muted;
    if (muted) {
      this.killAllVoices();
    } else if (!this.suppressWebAudio && this.isPlaying) {
      this.initContext();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : 0.3, this.ctx.currentTime);
    }
  }

  /** Lazily creates and resumes the WebAudio AudioContext and master lowpass/analyser signal chain. */
  private initContext() {
    if (this.suppressWebAudio || this.standaloneMuted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.standaloneMuted ? 0 : 0.3, this.ctx.currentTime);

      this.filterNode = this.ctx.createBiquadFilter();
      this.filterNode.type = 'lowpass';
      this.filterNode.frequency.setValueAtTime(3200, this.ctx.currentTime);
      this.filterNode.Q.setValueAtTime(1.5, this.ctx.currentTime);

      this.analyserNode = this.ctx.createAnalyser();
      this.analyserNode.fftSize = 512;
      this.analyserNode.smoothingTimeConstant = 0.75;

      this.filterNode.connect(this.masterGain);
      this.masterGain.connect(this.analyserNode);
      this.analyserNode.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /** Returns the WebAudio `AnalyserNode` for optional waveform/spectrum visualizers, or `null` when suppressed. */
  public getAnalyserNode(): AnalyserNode | null {
    if (this.suppressWebAudio) return null;
    this.initContext();
    return this.analyserNode;
  }

  /** Registers a listener invoked whenever the set of currently sounding MIDI pitches changes. */
  public setOnActivePitches(cb: (pitches: number[]) => void) {
    this.onActivePitchesCallback = cb;
  }

  /** Loads a new note list, sequence length (in PPQ), and base tempo into the sequencer. */
  public setSequence(notes: MidiNote[], totalPpq: number, bpm: number) {
    this.currentNotes = notes;
    this.sequenceLengthPpq = Math.max(1, totalPpq);
    this.tempoBpm = Math.min(320, Math.max(20, bpm));
    this.isEffectiveDirty = true;
  }

  /** Updates the manual audition tempo in BPM, clamped to [20, 320]. */
  public setTempo(bpm: number) {
    this.tempoBpm = Math.min(320, Math.max(20, bpm));
  }

  /** Returns the engine's current base tempo in BPM. */
  public getTempo(): number {
    return this.tempoBpm;
  }

  /** Updates real-time playback parameters and invalidates the cached arpeggiated note list if arp settings changed. */
  public setParameters(params: PluginParameters) {
    const prevArp = this.params.arpEnabled;
    const prevMode = this.params.arpMode;
    const prevRate = this.params.arpRate;
    const prevOct = this.params.arpOctaves;
    const prevGate = this.params.arpGate;

    this.params = { ...params };

    if (
      prevArp !== params.arpEnabled ||
      prevMode !== params.arpMode ||
      prevRate !== params.arpRate ||
      prevOct !== params.arpOctaves ||
      prevGate !== params.arpGate
    ) {
      this.isEffectiveDirty = true;
    }
  }

  /** Returns either the raw notes or the lazily recomputed arpeggiated note list. */
  private getEffectiveNotes(): MidiNote[] {
    if (!this.isEffectiveDirty) {
      return this.effectiveNotes;
    }

    if (this.params.arpEnabled) {
      this.effectiveNotes = arpeggiateNotes(this.currentNotes, this.sequenceLengthPpq, {
        mode: this.params.arpMode,
        rate: this.params.arpRate,
        octaves: this.params.arpOctaves,
        gate: this.params.arpGate,
      });
    } else {
      this.effectiveNotes = this.currentNotes;
    }
    this.isEffectiveDirty = false;
    return this.effectiveNotes;
  }

  /** Registers the UI callback notified on each playhead PPQ advance. */
  public setOnPlayheadUpdate(cb: (ppq: number) => void) {
    this.onPlayheadCallback = cb;
  }

  /** Registers the UI callback notified when play/stop state changes. */
  public setOnStateChange(cb: (playing: boolean) => void) {
    this.onStateChangeCallback = cb;
  }

  /** Resolves the clamped [loopStart, loopEnd] PPQ window from the active A/B loop locators. */
  private getActiveLoopBounds(): { loopStart: number; loopEnd: number } {
    const seqLen = Math.max(0.5, this.sequenceLengthPpq);
    const loopStart = Math.max(0, Math.min(seqLen - 0.25, this.params.loopStartPpq ?? 0));
    const rawEnd = this.params.loopEndPpq;
    const loopEnd =
      rawEnd !== null && rawEnd !== undefined && rawEnd > loopStart + 0.24
        ? Math.min(seqLen, rawEnd)
        : seqLen;
    return { loopStart, loopEnd };
  }

  /** Starts playback (and notifies C++ when hosted in JUCE). */
  public play() {
    if (this.forwardToJuce) {
      emitToJuce('transportCommand', { action: 'play' });
    }
    if (this.suppressWebAudio) {
      this.isPlaying = true;
      if (this.onStateChangeCallback) this.onStateChangeCallback(true);
      return;
    }
    this.initContext();
    if (this.isPlaying) return;

    const { loopStart, loopEnd } = this.getActiveLoopBounds();
    if (this.currentPpq < loopStart || this.currentPpq >= loopEnd) {
      this.currentPpq = loopStart;
      if (this.onPlayheadCallback) this.onPlayheadCallback(this.currentPpq);
    }

    this.isPlaying = true;
    this.lastTimestamp = performance.now();
    if (this.onStateChangeCallback) this.onStateChangeCallback(true);

    this.tickLoop();
  }

  /** Internal pause routine shared by `pause()` and `stop()` so `stop()` doesn't emit a duplicate pause event to C++. */
  private pauseInternal(emitJuceEvent: boolean) {
    if (emitJuceEvent && this.forwardToJuce) {
      emitToJuce('transportCommand', { action: 'pause' });
    }
    this.isPlaying = false;
    if (this.suppressWebAudio) {
      if (this.onStateChangeCallback) this.onStateChangeCallback(false);
      return;
    }
    this.killAllVoices();
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.onStateChangeCallback) this.onStateChangeCallback(false);
  }

  /** Pauses playback at the current playhead position and silences sounding voices. */
  public pause() {
    this.pauseInternal(true);
  }

  /** Stops playback, silences voices, and rewinds the playhead to the A loop start locator. */
  public stop() {
    const { loopStart } = this.getActiveLoopBounds();
    if (this.forwardToJuce) {
      emitToJuce('transportCommand', { action: 'stop' });
    }
    this.pauseInternal(false);
    this.currentPpq = loopStart;
    if (this.onPlayheadCallback) this.onPlayheadCallback(loopStart);
    if (!this.suppressWebAudio) {
      this.notifyActivePitches();
    }
  }

  /** Jumps the playhead to `ppq`, killing any currently ringing voices to avoid stuck notes. */
  public seek(ppq: number) {
    this.currentPpq = Math.max(0, Math.min(this.sequenceLengthPpq, ppq));
    if (this.forwardToJuce) {
      emitToJuce('transportCommand', { action: 'seek', ppq: this.currentPpq });
    }
    if (!this.suppressWebAudio) {
      this.killAllVoices();
    }
    if (this.onPlayheadCallback) this.onPlayheadCallback(this.currentPpq);
  }

  /** Returns whether the audition transport is currently playing. */
  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  /** Returns the current playhead position in quarter notes (PPQ). */
  public getCurrentPpq(): number {
    return this.currentPpq;
  }

  /**
   * Triggers a single one-shot preview note (e.g. when clicking a piano key or inserting/dragging a note).
   * Always forwards to C++ when hosted in JUCE, and also sounds locally unless muted/suppressed.
   */
  public auditionNote(pitch: number, velocity: number = 0.75, durationSeconds: number = 0.35) {
    if (this.forwardToJuce) {
      const transposedPitch = Math.min(127, Math.max(0, pitch + this.params.transpose));
      emitToJuce('auditionNote', {
        pitch: transposedPitch,
        velocity: Math.min(1.0, Math.max(0.05, velocity)),
        durationSeconds,
      });
    }
    if (this.suppressWebAudio || this.standaloneMuted) {
      return;
    }
    this.initContext();
    this.playSynthesizerVoice({
      id: -999,
      pitch,
      startPpq: 0,
      durationPpq: (durationSeconds * (this.tempoBpm || 120)) / 60,
      velocity,
      channel: 1,
    });
  }

  /** `requestAnimationFrame` transport loop that advances PPQ time and fires notes crossing the window. */
  private tickLoop = () => {
    if (!this.isPlaying) return;

    const now = performance.now();
    const deltaMs = now - this.lastTimestamp;
    this.lastTimestamp = now;

    const effectiveBpm = this.tempoBpm * Math.max(0.1, this.params.speedMultiplier);
    const ppqPerMs = effectiveBpm / (60 * 1000);
    const deltaPpq = deltaMs * ppqPerMs;

    const { loopStart, loopEnd } = this.getActiveLoopBounds();
    const prevPpq = this.currentPpq < loopStart ? loopStart : this.currentPpq;
    let nextPpq = prevPpq + deltaPpq;

    // Check for note triggers in the current time step
    if (nextPpq >= loopEnd) {
      if (this.params.loop) {
        // Trigger notes in tail of A/B loop
        this.triggerNotesInRange(prevPpq, loopEnd);
        const loopSpan = Math.max(0.25, loopEnd - loopStart);
        nextPpq = loopStart + ((nextPpq - loopStart) % loopSpan);
        // Trigger notes at start of A/B loop
        this.triggerNotesInRange(loopStart, nextPpq);
      } else {
        this.triggerNotesInRange(prevPpq, loopEnd);
        this.stop();
        return;
      }
    } else {
      this.triggerNotesInRange(prevPpq, nextPpq);
    }

    this.currentPpq = nextPpq;
    if (this.onPlayheadCallback) {
      this.onPlayheadCallback(this.currentPpq);
    }

    this.animFrameId = requestAnimationFrame(this.tickLoop);
  };

  /** Triggers every effective note whose `startPpq` falls inside `[startPpq, endPpq)`. */
  private triggerNotesInRange(startPpq: number, endPpq: number) {
    const notesToPlay = this.getEffectiveNotes();
    for (const note of notesToPlay) {
      if (note.startPpq >= startPpq && note.startPpq < endPpq) {
        this.playSynthesizerVoice(note);
      }
    }
  }

  /** Decrements the active-note reference count for `pitch`, removing it when no voices remain. */
  private decrementPitchCount(pitch: number) {
    const count = this.activePitchCounts.get(pitch) ?? 0;
    if (count <= 1) {
      this.activePitchCounts.delete(pitch);
    } else {
      this.activePitchCounts.set(pitch, count - 1);
    }
  }

  /**
   * Allocates a dual-oscillator (saw + slightly detuned triangle) WebAudio voice with an ADSR
   * envelope routed through the shared lowpass filter, enforcing `MAX_POLYPHONY` voice stealing
   * and deterministic node disconnection when the voice finishes.
   */
  private playSynthesizerVoice(note: MidiNote) {
    if (this.suppressWebAudio || this.standaloneMuted || !this.ctx || !this.filterNode) return;

    // Voice stealing to bound polyphony & WebAudio node count
    while (this.activeVoices.length >= AudioSynthesizerEngine.MAX_POLYPHONY) {
      const oldest = this.activeVoices.shift();
      if (oldest) {
        if (oldest.timerId !== null) clearTimeout(oldest.timerId);
        oldest.stop();
        this.decrementPitchCount(oldest.pitch);
      }
    }

    const transposedPitch = Math.min(127, Math.max(0, note.pitch + this.params.transpose));
    const rawVel = note.velocity;
    const finalVel = Math.min(1.0, Math.max(0.05, rawVel * this.params.velocityScale + this.params.velocityOffset / 127));

    // Frequency from MIDI pitch
    const freq = 440 * Math.pow(2, (transposedPitch - 69) / 12);

    const now = this.ctx.currentTime;
    const effectiveBpm = this.tempoBpm * Math.max(0.1, this.params.speedMultiplier);
    const durationSeconds = Math.min(12, Math.max(0.05, (note.durationPpq * 60) / effectiveBpm));

    // Oscillator 1: Warm saw
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, now);

    // Oscillator 2: Slightly detuned sub/triangle
    const osc2 = this.ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 0.998, now);

    // Voice Gain Envelope (ADSR)
    const voiceGain = this.ctx.createGain();
    const attack = 0.015;
    const release = 0.08;
    const sustainLevel = finalVel * 0.45;

    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.exponentialRampToValueAtTime(finalVel * 0.6, now + attack);
    voiceGain.gain.exponentialRampToValueAtTime(sustainLevel, now + attack + 0.08);

    const stopTime = now + durationSeconds;
    voiceGain.gain.setValueAtTime(sustainLevel, stopTime);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopTime + release);

    osc1.connect(voiceGain);
    osc2.connect(voiceGain);
    voiceGain.connect(this.filterNode);

    let cleanedUp = false;
    const disconnectNodes = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      try {
        osc1.disconnect();
        osc2.disconnect();
        voiceGain.disconnect();
      } catch {
        // ignore disconnect race
      }
    };

    osc1.onended = disconnectNodes;

    osc1.start(now);
    osc2.start(now);
    osc1.stop(stopTime + release + 0.05);
    osc2.stop(stopTime + release + 0.05);

    this.activePitchCounts.set(transposedPitch, (this.activePitchCounts.get(transposedPitch) ?? 0) + 1);
    this.notifyActivePitches();

    const voiceEntry: {
      noteId: number;
      pitch: number;
      timerId: ReturnType<typeof setTimeout> | null;
      stop: () => void;
    } = {
      noteId: note.id,
      pitch: transposedPitch,
      timerId: null,
      stop: () => {
        try {
          const ctxTime = this.ctx ? this.ctx.currentTime : now;
          voiceGain.gain.cancelScheduledValues(ctxTime);
          voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), ctxTime);
          voiceGain.gain.linearRampToValueAtTime(0.0001, ctxTime + 0.01);
          osc1.stop(ctxTime + 0.02);
          osc2.stop(ctxTime + 0.02);
        } catch {
          disconnectNodes();
        }
      },
    };

    this.activeVoices.push(voiceEntry);

    voiceEntry.timerId = setTimeout(() => {
      voiceEntry.timerId = null;
      const idx = this.activeVoices.indexOf(voiceEntry);
      if (idx !== -1) {
        this.activeVoices.splice(idx, 1);
        this.decrementPitchCount(transposedPitch);
        this.notifyActivePitches();
      }
      disconnectNodes();
    }, (durationSeconds + release + 0.06) * 1000);
  }

  /** Emits the list of currently sounding MIDI pitches to any registered listener. */
  private notifyActivePitches() {
    if (this.onActivePitchesCallback) {
      this.onActivePitchesCallback(Array.from(this.activePitchCounts.keys()));
    }
  }

  /** Immediately ramps down and disconnects every active WebAudio voice and clears pending timers. */
  private killAllVoices() {
    for (const v of this.activeVoices) {
      if (v.timerId !== null) {
        clearTimeout(v.timerId);
        v.timerId = null;
      }
      v.stop();
    }
    this.activeVoices = [];
    this.activePitchCounts.clear();
    this.notifyActivePitches();
  }
}

/** Shared singleton instance of the audition synthesizer & sequencer. */
export const synthAudioEngine = new AudioSynthesizerEngine();
