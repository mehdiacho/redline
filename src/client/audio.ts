export type MusicTrack = "lobby" | "race";

/**
 * Procedural Web Audio synthesizer for REDLINE:
 * - Two distinct motorsport soundtracks:
 *   1. "lobby": Sleek 104 BPM Gran Turismo / showroom lounge-synth (warm Rhodes
 *      chord pads, syncopated bass, brushed hi-hat groove, subtle bell motif)
 *   2. "race": High-energy 136 BPM driving synthwave (4-on-the-floor kick,
 *      snappy snare, 16th hats, pumping rolling bass, supersaw stabs & arp)
 * - Dynamic continuous engine hum + tire drift screech
 * - Countdown lights, boost pad, lap chime, finish fanfare, crisp UI ticks
 * - 0..1 volume where 0.5 is comfortable baseline and 1.0 is ~2.4x louder via limiter
 */
class RaceAudio {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfxMaster: GainNode | null = null;
  private musicMaster: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;

  private sfxVolume = 0.5;
  private musicVolume = 0.5;
  private currentTrack: MusicTrack = "lobby";
  private musicTimer: number | null = null;
  private musicStep = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;
      this.compressor.connect(this.ctx.destination);

      this.sfxMaster = this.ctx.createGain();
      this.sfxMaster.gain.value = this.mapSfxGain(this.sfxVolume);
      this.sfxMaster.connect(this.compressor);

      this.musicMaster = this.ctx.createGain();
      this.musicMaster.gain.value = this.mapMusicGain(this.musicVolume);
      this.musicMaster.connect(this.compressor);

      // Shared white noise buffer for drums & tire screech
      const bufSize = this.ctx.sampleRate * 1.5;
      this.noiseBuffer = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.setupEngineAndDrift(this.ctx);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private setupEngineAndDrift(ctx: AudioContext): void {
    if (!this.sfxMaster || !this.noiseBuffer) return;

    this.engineOsc = ctx.createOscillator();
    this.engineSub = ctx.createOscillator();
    this.engineFilter = ctx.createBiquadFilter();
    this.engineGain = ctx.createGain();

    this.engineOsc.type = "sawtooth";
    this.engineSub.type = "triangle";
    this.engineOsc.frequency.value = 68;
    this.engineSub.frequency.value = 34;

    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 280;
    this.engineGain.gain.value = 0;

    this.engineOsc.connect(this.engineFilter);
    this.engineSub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxMaster);

    this.engineOsc.start();
    this.engineSub.start();

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 1450;
    band.Q.value = 3.2;

    this.driftGain = ctx.createGain();
    this.driftGain.gain.value = 0;

    noise.connect(band);
    band.connect(this.driftGain);
    this.driftGain.connect(this.sfxMaster);
    noise.start();
  }

  private mapSfxGain(v: number): number {
    const c = Math.max(0, Math.min(1, v));
    if (c === 0) return 0;
    return c <= 0.5 ? c * 2.0 : 1.0 + (c - 0.5) * 2.8;
  }

  private mapMusicGain(v: number): number {
    const c = Math.max(0, Math.min(1, v));
    if (c === 0) return 0;
    return c <= 0.5 ? c * 0.24 : 0.12 + (c - 0.5) * 0.42;
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && this.musicVolume > 0 && this.musicTimer === null) {
      this.startMusic();
    }
  }

  setMusicTrack(track: MusicTrack): void {
    if (this.currentTrack === track) return;
    this.currentTrack = track;
    if (this.musicTimer !== null) {
      this.stopMusic();
      this.musicStep = 0;
      if (this.musicVolume > 0) {
        this.startMusic();
      }
    }
  }

  setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    if (this.ctx && this.sfxMaster) {
      this.sfxMaster.gain.setTargetAtTime(
        this.mapSfxGain(this.sfxVolume),
        this.ctx.currentTime,
        0.02
      );
    }
  }

  setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.ctx && this.musicMaster) {
      this.musicMaster.gain.setTargetAtTime(
        this.mapMusicGain(this.musicVolume),
        this.ctx.currentTime,
        0.03
      );
    }
    if (this.musicVolume > 0) this.startMusic();
    else this.stopMusic();
  }

  /* -------------------- UI & Gameplay SFX -------------------- */

  playUiMove(): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.035);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(g);
    g.connect(this.sfxMaster);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playUiConfirm(): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    [523.25, 783.99].forEach((f, i) => {
      const t = now + i * 0.045;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(this.sfxMaster!);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  updateTelemetry(
    active: boolean,
    speedRatio: number,
    isBoosting: boolean,
    isDrifting: boolean
  ): void {
    if (
      !this.ctx ||
      !this.engineOsc ||
      !this.engineSub ||
      !this.engineGain ||
      !this.engineFilter ||
      !this.driftGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active || this.sfxVolume <= 0) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.driftGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const r = Math.max(0, Math.min(1.4, speedRatio));
    const baseFreq = 64 + r * 145 + (isBoosting ? 58 : 0);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(
      260 + r * 680 + (isBoosting ? 500 : 0),
      now,
      0.04
    );
    this.engineGain.gain.setTargetAtTime(
      0.04 + r * 0.042 + (isBoosting ? 0.025 : 0),
      now,
      0.05
    );
    this.driftGain.gain.setTargetAtTime(isDrifting ? 0.05 : 0, now, 0.04);
  }

  playCountdown(go: boolean): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(go ? 880 : 440, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(go ? 0.24 : 0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (go ? 0.38 : 0.18));
    osc.connect(gain);
    gain.connect(this.sfxMaster);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  playBoostPad(): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1800;
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxMaster);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  playLap(): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    [587.33, 880].forEach((f, i) => {
      const t = now + i * 0.08;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(this.sfxMaster!);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  playFinish(): void {
    if (this.sfxVolume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxMaster) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const t = now + i * 0.09;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(g);
      g.connect(this.sfxMaster!);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  /* -------------------- Music Synthesis Helpers -------------------- */

  private triggerKick(now: number, punch = 0.65, decay = 0.24): void {
    if (!this.ctx || !this.musicMaster) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.11);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(punch, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + decay);
    osc.connect(g);
    g.connect(this.musicMaster);
    osc.start(now);
    osc.stop(now + decay + 0.02);
  }

  private triggerSnare(now: number, vol = 0.32): void {
    if (!this.ctx || !this.musicMaster || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "bandpass";
    hp.frequency.value = 1800;
    hp.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicMaster);
    src.start(now);
    src.stop(now + 0.15);

    // Snare body snap
    const body = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    body.type = "triangle";
    body.frequency.setValueAtTime(210, now);
    body.frequency.exponentialRampToValueAtTime(110, now + 0.07);
    bg.gain.setValueAtTime(vol * 0.6, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    body.connect(bg);
    bg.connect(this.musicMaster);
    body.start(now);
    body.stop(now + 0.09);
  }

  private triggerHat(now: number, vol = 0.1, open = false): void {
    if (!this.ctx || !this.musicMaster || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7200;
    const g = this.ctx.createGain();
    const dur = open ? 0.16 : 0.045;
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicMaster);
    src.start(now);
    src.stop(now + dur + 0.01);
  }

  private triggerChord(
    now: number,
    freqs: number[],
    dur: number,
    vol: number,
    cutoff: number,
    type: OscillatorType = "triangle"
  ): void {
    if (!this.ctx || !this.musicMaster) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff * 1.4, now);
    filter.frequency.exponentialRampToValueAtTime(cutoff * 0.65, now + dur);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.045);
    g.gain.setValueAtTime(vol * 0.78, now + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    filter.connect(g);
    g.connect(this.musicMaster);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f, now);
      // Slight lush stereo-like warmth detune
      osc.detune.setValueAtTime((Math.random() - 0.5) * 9, now);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }
  }

  private triggerBass(
    now: number,
    freq: number,
    dur: number,
    vol: number,
    cutoff: number,
    type: OscillatorType = "sawtooth"
  ): void {
    if (!this.ctx || !this.musicMaster) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff * 1.5, now);
    filter.frequency.exponentialRampToValueAtTime(cutoff * 0.5, now + dur);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(filter);
    filter.connect(g);
    g.connect(this.musicMaster);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /**
   * 104 BPM sleek Gran Turismo / showroom lounge-synth (16th-note step = 144ms).
   * Progression: Fm9 -> Dbmaj7 -> Abmaj7 -> C7sus4
   */
  private tickLobby(step: number, now: number): void {
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;

    const chords = [
      [174.61, 207.65, 261.63, 311.13, 392.0], // Fm9
      [138.59, 174.61, 207.65, 261.63, 311.13], // Dbmaj7(9)
      [207.65, 261.63, 311.13, 392.0], // Abmaj7
      [130.81, 174.61, 196.0, 233.08, 293.66], // C7sus4(9)
    ];
    const bassRoots = [87.31, 69.3, 103.83, 65.41];

    // Warm electric-piano Rhodes chords (downbeat + tasteful syncopated stab on 10)
    if (s === 0) {
      this.triggerChord(now, chords[bar], 1.35, 0.24, 1050, "triangle");
    } else if (s === 10) {
      this.triggerChord(now, chords[bar].slice(1), 0.72, 0.14, 900, "sine");
    }

    // Smooth syncopated lounge sub-bass
    const root = bassRoots[bar];
    if (s === 0) this.triggerBass(now, root, 0.5, 0.42, 320, "triangle");
    if (s === 6) this.triggerBass(now, root * 1.5, 0.28, 0.28, 280, "triangle");
    if (s === 10) this.triggerBass(now, root, 0.35, 0.34, 300, "triangle");
    if (s === 14) this.triggerBass(now, root * 2, 0.22, 0.22, 380, "sine");

    // Laid-back cruising drums
    if (s === 0 || s === 10) this.triggerKick(now, 0.48, 0.28);
    if (s === 8) this.triggerSnare(now, 0.14);
    if (s % 2 === 0) {
      this.triggerHat(now, s % 4 === 2 ? 0.08 : 0.04, s === 14);
    }

    // Sparse shimmering showroom bell motif
    const bellNotes = [
      [523.25, 0, 0, 0, 0, 0, 622.25, 0, 0, 0, 0, 0, 783.99, 0, 0, 0],
      [698.46, 0, 0, 0, 0, 0, 523.25, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [622.25, 0, 0, 0, 0, 0, 783.99, 0, 0, 0, 0, 0, 932.33, 0, 0, 0],
      [783.99, 0, 0, 0, 0, 0, 698.46, 0, 0, 0, 587.33, 0, 0, 0, 0, 0],
    ];
    const bn = bellNotes[bar][s];
    if (bn > 0 && this.ctx && this.musicMaster) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(bn, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
      osc.connect(g);
      g.connect(this.musicMaster);
      osc.start(now);
      osc.stop(now + 0.78);
    }
  }

  /**
   * 136 BPM driving synthwave / arcade drift race track (16th-note step = 110ms).
   * Progression: Am -> F -> C -> G
   */
  private tickRace(step: number, now: number): void {
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;

    const chords = [
      [220.0, 261.63, 329.63], // Am
      [174.61, 220.0, 261.63], // F
      [130.81, 196.0, 261.63, 329.63], // C
      [196.0, 246.94, 293.66], // G
    ];
    const roots = [55.0, 43.65, 65.41, 49.0];

    // 4-on-the-floor kick
    if (s % 4 === 0) this.triggerKick(now, 0.72, 0.22);
    // Snappy snare on 2 & 4
    if (s === 4 || s === 12) this.triggerSnare(now, 0.34);
    // Driving 16th hi-hats with open off-beat accents
    this.triggerHat(now, s % 2 === 1 ? 0.1 : 0.045, s % 4 === 2);

    // Pumping rolling 16th synthwave bassline (ducked slightly on kick steps)
    const root = roots[bar];
    const bassFreq = s % 4 === 2 ? root * 2 : root;
    const bassVol = s % 4 === 0 ? 0.2 : 0.42;
    this.triggerBass(now, bassFreq, 0.1, bassVol, 520, "sawtooth");

    // Wide chord stabs on beat 1 and syncopated push
    if (s === 0 || s === 10) {
      this.triggerChord(now, chords[bar], 0.42, 0.18, 1650, "sawtooth");
    }

    // Energetic driving arp melody
    const arps = [
      [440, 0, 523.25, 0, 659.25, 0, 523.25, 659.25, 880, 0, 659.25, 0, 523.25, 0, 440, 0],
      [349.23, 0, 440, 0, 523.25, 0, 440, 523.25, 698.46, 0, 523.25, 0, 440, 0, 349.23, 0],
      [523.25, 0, 659.25, 0, 783.99, 0, 659.25, 783.99, 1046.5, 0, 783.99, 0, 659.25, 0, 523.25, 0],
      [392, 0, 493.88, 0, 587.33, 0, 493.88, 587.33, 783.99, 0, 587.33, 0, 493.88, 0, 392, 0],
    ];
    const note = arps[bar][s];
    if (note > 0 && this.ctx && this.musicMaster) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(note, now);
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(2400, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.2, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.musicMaster);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  startMusic(): void {
    if (this.musicVolume <= 0 || this.musicTimer !== null) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicMaster) return;

    const stepMs = this.currentTrack === "lobby" ? 144 : 110;
    this.musicTimer = window.setInterval(() => {
      if (this.musicVolume <= 0 || !this.ctx || !this.musicMaster) return;
      if (this.ctx.state !== "running") return;
      const now = this.ctx.currentTime + 0.015;
      const step = this.musicStep++;
      if (this.currentTrack === "lobby") {
        this.tickLobby(step, now);
      } else {
        this.tickRace(step, now);
      }
    }, stepMs);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const raceAudio = new RaceAudio();
