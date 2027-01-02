export type SoundType = 'buy' | 'sell' | 'tp' | 'sl' | 'combat';

const HAPTIC_PATTERNS: Record<SoundType, number | number[]> = {
  buy: [12, 35, 18],
  sell: [18, 40, 12],
  tp: [15, 45, 25, 45, 40],
  sl: [60, 50, 80],
  combat: [45, 35, 45, 35, 75],
};

export function triggerHaptic(pattern: number | number[] = 8): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore on browsers that block vibration without gesture or lack support
  }
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public unlock(): void {
    try {
      const ctx = this.getContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume();
      }
    } catch {
      // Ignore autoplay errors before user interaction
    }
  }

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  public play(type: SoundType): void {
    // Haptic feedback fires even when audio is muted so mobile alerts remain noticeable
    triggerHaptic(HAPTIC_PATTERNS[type]);
    if (!this.enabled) return;
    try {
      const ctx = this.getContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const now = ctx.currentTime;

      if (type === 'buy') {
        this.tone(ctx, 'triangle', 660, 0, 0.14, 0.18);
        this.tone(ctx, 'triangle', 990, 0.08, 0.28, 0.22);
      } else if (type === 'sell') {
        this.tone(ctx, 'sawtooth', 460, 0, 0.14, 0.11);
        this.tone(ctx, 'square', 310, 0.09, 0.28, 0.12);
      } else if (type === 'tp') {
        // Ascending crisp triumph triad
        this.tone(ctx, 'sine', 523.25, 0, 0.18, 0.18);
        this.tone(ctx, 'sine', 659.25, 0.09, 0.2, 0.2);
        this.tone(ctx, 'triangle', 1046.5, 0.18, 0.42, 0.22);
      } else if (type === 'sl') {
        // Low muted double thud
        this.tone(ctx, 'sawtooth', 210, 0, 0.16, 0.12);
        this.tone(ctx, 'sawtooth', 140, 0.12, 0.26, 0.14);
      } else if (type === 'combat') {
        // Tactical war-mode alert sweep
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.linearRampToValueAtTime(880, now + 0.18);
        osc.frequency.linearRampToValueAtTime(420, now + 0.4);
        osc.frequency.linearRampToValueAtTime(920, now + 0.65);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.95);
      }
    } catch {
      // Silently ignore Web Audio failures on restricted browsers
    }
  }

  private tone(
    ctx: AudioContext,
    wave: OscillatorType,
    freq: number,
    delay: number,
    duration: number,
    peakGain: number
  ): void {
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }
}

export const audioEngine = new AudioEngine();
