/**
 * Procedural Web Audio synthesizer for REDLINE:
 * - Dynamic continuous engine hum + drift tire screech
 * - Countdown lights, boost pad whoosh, lap chime, finish fanfare
 * - Driving synth BGM loop
 * - 0..1 volume where 0.5 is comfortable baseline and 1.0 is ~2.4x louder via limiter
 */
class RaceAudio {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfxMaster: GainNode | null = null;
  private musicMaster: GainNode | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private driftGain: GainNode | null = null;

  private sfxVolume = 0.5;
  private musicVolume = 0.5;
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
      this.compressor.connect(this.ctx.destination);

      this.sfxMaster = this.ctx.createGain();
      this.sfxMaster.gain.value = this.mapSfxGain(this.sfxVolume);
      this.sfxMaster.connect(this.compressor);

      this.musicMaster = this.ctx.createGain();
      this.musicMaster.gain.value = this.mapMusicGain(this.musicVolume);
      this.musicMaster.connect(this.compressor);

      this.setupEngineAndDrift(this.ctx);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private setupEngineAndDrift(ctx: AudioContext): void {
    if (!this.sfxMaster) return;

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

    // Tire screech noise loop
    const bufSize = ctx.sampleRate * 1.2;
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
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
    return c <= 0.5 ? c * 0.14 : 0.07 + (c - 0.5) * 0.3;
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && this.musicVolume > 0 && this.musicTimer === null) {
      this.startMusic();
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
      0.045 + r * 0.045 + (isBoosting ? 0.025 : 0),
      now,
      0.05
    );
    this.driftGain.gain.setTargetAtTime(isDrifting ? 0.055 : 0, now, 0.04);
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

  startMusic(): void {
    if (this.musicVolume <= 0 || this.musicTimer !== null) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.musicMaster) return;

    // Punchy outrun/motorsport bassline (126 BPM, 8th notes)
    const bass = [
      110, 110, 110, 110, 87.31, 87.31, 87.31, 87.31,
      98, 98, 98, 98, 82.41, 82.41, 98, 110,
    ];
    const lead = [
      440, 0, 523.25, 440, 392, 0, 349.23, 392,
      440, 0, 587.33, 523.25, 493.88, 0, 392, 0,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.musicVolume <= 0 || !this.ctx || !this.musicMaster) return;
      if (this.ctx.state !== "running") return;
      const now = this.ctx.currentTime;
      const s = this.musicStep++;

      const bf = bass[s % bass.length];
      const bOsc = this.ctx.createOscillator();
      const bEnv = this.ctx.createGain();
      const bFilt = this.ctx.createBiquadFilter();
      bOsc.type = "sawtooth";
      bOsc.frequency.setValueAtTime(bf, now);
      bFilt.type = "lowpass";
      bFilt.frequency.setValueAtTime(420, now);
      bEnv.gain.setValueAtTime(0.001, now);
      bEnv.gain.linearRampToValueAtTime(0.42, now + 0.015);
      bEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      bOsc.connect(bFilt);
      bFilt.connect(bEnv);
      bEnv.connect(this.musicMaster);
      bOsc.start(now);
      bOsc.stop(now + 0.22);

      const lf = lead[s % lead.length];
      if (lf > 0) {
        const lOsc = this.ctx.createOscillator();
        const lEnv = this.ctx.createGain();
        lOsc.type = "triangle";
        lOsc.frequency.setValueAtTime(lf, now);
        lEnv.gain.setValueAtTime(0.001, now);
        lEnv.gain.linearRampToValueAtTime(0.28, now + 0.015);
        lEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        lOsc.connect(lEnv);
        lEnv.connect(this.musicMaster);
        lOsc.start(now);
        lOsc.stop(now + 0.23);
      }
    }, 238);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const raceAudio = new RaceAudio();
