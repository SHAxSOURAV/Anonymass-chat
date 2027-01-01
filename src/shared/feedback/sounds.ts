/** Zero-asset Messenger-inspired synthesized cues using Web Audio API. */

import { isSoundEnabled } from "./sound-prefs";

let audioCtx: AudioContext | null = null;
let unlockInstalled = false;
const lastPlayedAt = new Map<string, number>();

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

function getOrCreateContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

export function unlockAudio(): void {
  const ctx = getOrCreateContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
}

export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const events: Array<keyof WindowEventMap> = ["pointerdown", "touchstart", "keydown"];
  const onFirstGesture = () => {
    unlockAudio();
    for (const ev of events) {
      window.removeEventListener(ev, onFirstGesture);
    }
  };
  for (const ev of events) {
    window.addEventListener(ev, onFirstGesture, { passive: true });
  }
}

function canPlay(cue: string, cooldownMs: number): AudioContext | null {
  if (!isSoundEnabled()) return null;
  const nowMs = Date.now();
  const prev = lastPlayedAt.get(cue) ?? 0;
  if (nowMs - prev < cooldownMs) return null;
  const ctx = getOrCreateContext();
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
  if (ctx.state !== "running") return null;
  lastPlayedAt.set(cue, nowMs);
  return ctx;
}

interface ToneOptions {
  type?: OscillatorType;
  startFreq: number;
  endFreq?: number;
  delay?: number;
  duration: number;
  peakGain: number;
  lowpassHz?: number;
}

function playTone(ctx: AudioContext, opts: ToneOptions): void {
  const t0 = ctx.currentTime + (opts.delay ?? 0);
  const t1 = t0 + opts.duration;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.startFreq, t0);
  if (opts.endFreq && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), t1);
  }

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(opts.peakGain, t0 + Math.min(0.012, opts.duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, t1);

  if (opts.lowpassHz) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(opts.lowpassHz, t0);
    osc.connect(filter);
    filter.connect(gain);
  } else {
    osc.connect(gain);
  }

  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t1 + 0.01);
}

/** Crisp outgoing bubble pop when a message or photo is sent. */
export function soundSend(): void {
  const ctx = canPlay("send", 70);
  if (!ctx) return;
  playTone(ctx, {
    type: "sine",
    startFreq: 320,
    endFreq: 640,
    duration: 0.075,
    peakGain: 0.11,
    lowpassHz: 2200,
  });
}

/** Messenger-style incoming pop-ding; brighter when tab is backgrounded. */
export function soundReceive(isBackground = false): void {
  const ctx = canPlay("receive", 120);
  if (!ctx) return;
  if (isBackground) {
    playTone(ctx, { type: "sine", startFreq: 880, duration: 0.1, peakGain: 0.16 });
    playTone(ctx, {
      type: "sine",
      startFreq: 1318.51,
      delay: 0.075,
      duration: 0.18,
      peakGain: 0.15,
    });
    return;
  }
  playTone(ctx, {
    type: "sine",
    startFreq: 520,
    endFreq: 880,
    duration: 0.065,
    peakGain: 0.11,
    lowpassHz: 3200,
  });
  playTone(ctx, {
    type: "sine",
    startFreq: 1174.66,
    delay: 0.045,
    duration: 0.14,
    peakGain: 0.09,
    lowpassHz: 4200,
  });
}

/** Ultra-subtle tick when an outgoing message is delivered. */
export function soundDelivered(): void {
  const ctx = canPlay("delivered", 600);
  if (!ctx) return;
  playTone(ctx, {
    type: "sine",
    startFreq: 1480,
    duration: 0.032,
    peakGain: 0.04,
    lowpassHz: 3600,
  });
}

/** Gentle airy chime when an outgoing message is seen. */
export function soundSeen(): void {
  const ctx = canPlay("seen", 600);
  if (!ctx) return;
  playTone(ctx, {
    type: "sine",
    startFreq: 1046.5,
    endFreq: 1318.51,
    duration: 0.07,
    peakGain: 0.045,
    lowpassHz: 3600,
  });
}

/** Friendly rising two-note chime when the partner joins the room. */
export function soundPartnerJoined(): void {
  const ctx = canPlay("join", 800);
  if (!ctx) return;
  playTone(ctx, { type: "sine", startFreq: 523.25, duration: 0.095, peakGain: 0.1 });
  playTone(ctx, {
    type: "sine",
    startFreq: 783.99,
    delay: 0.085,
    duration: 0.14,
    peakGain: 0.11,
  });
}

/** Quiet bubble tick only when partner starts typing (throttled). */
export function soundTypingStart(): void {
  const ctx = canPlay("typing", 4000);
  if (!ctx) return;
  playTone(ctx, {
    type: "sine",
    startFreq: 420,
    endFreq: 560,
    duration: 0.032,
    peakGain: 0.025,
    lowpassHz: 1800,
  });
}

/** Low muted double-thud on send, upload, or password errors. */
export function soundError(): void {
  const ctx = canPlay("error", 200);
  if (!ctx) return;
  playTone(ctx, {
    type: "triangle",
    startFreq: 190,
    endFreq: 140,
    duration: 0.085,
    peakGain: 0.1,
    lowpassHz: 900,
  });
  playTone(ctx, {
    type: "triangle",
    startFreq: 165,
    endFreq: 120,
    delay: 0.09,
    duration: 0.095,
    peakGain: 0.09,
    lowpassHz: 800,
  });
}
