/** Synthesized Web Audio ringback (caller) and incoming ringtone (callee) loops. */

import { isSoundEnabled } from "../../shared/feedback/sound-prefs";

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

let ringCtx: AudioContext | null = null;
let ringTimer: number | null = null;

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined" || !isSoundEnabled()) return null;
  if (!ringCtx) {
    const Ctx = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
    if (!Ctx) return null;
    try {
      ringCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (ringCtx.state === "suspended") {
    void ringCtx.resume().catch(() => undefined);
  }
  return ringCtx;
}

function playBeep(
  ctx: AudioContext,
  freq: number,
  delay: number,
  duration: number,
  gainPeak: number,
): void {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.02);
  gain.gain.setValueAtTime(gainPeak, t0 + Math.max(0.03, duration - 0.04));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

export function stopAllCallTones(): void {
  if (ringTimer !== null) {
    window.clearInterval(ringTimer);
    ringTimer = null;
  }
}

/** Caller hears gentle dual-tone ringback only after callee confirms ringing. */
export function startRingbackTone(): void {
  stopAllCallTones();
  const pulse = () => {
    const ctx = ensureContext();
    if (ctx?.state !== "running") return;
    playBeep(ctx, 440, 0, 1.1, 0.045);
    playBeep(ctx, 480, 0, 1.1, 0.045);
  };
  pulse();
  ringTimer = window.setInterval(pulse, 3800);
}

/** Callee hears a soft repeating two-note chime while incoming call is ringing. */
export function startIncomingRingtone(): void {
  stopAllCallTones();
  const pulse = () => {
    const ctx = ensureContext();
    if (ctx?.state !== "running") return;
    playBeep(ctx, 659.25, 0, 0.22, 0.09);
    playBeep(ctx, 880, 0.24, 0.34, 0.095);
    playBeep(ctx, 659.25, 0.72, 0.22, 0.075);
    playBeep(ctx, 880, 0.96, 0.32, 0.08);
  };
  pulse();
  ringTimer = window.setInterval(pulse, 2600);
}
