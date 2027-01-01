import { Mic, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { hapticLight, hapticWarning } from "../../shared/feedback/haptics";
import { formatDuration } from "./media-helpers";

export interface RecordedVoiceNote {
  file: File;
  durationSeconds: number;
  waveform: number[];
}

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/webm",
];

function pickAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  for (const candidate of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return "";
}

function downsampleWaveform(samples: number[], target = 32): number[] {
  if (samples.length === 0) return Array.from({ length: target }, () => 30);
  const out: number[] = [];
  const step = samples.length / target;
  for (let i = 0; i < target; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = start; j < Math.min(end, samples.length); j += 1) sum += samples[j];
    out.push(Math.max(12, Math.min(100, Math.round(sum / (end - start)))));
  }
  return out;
}

interface VoiceRecorderProps {
  onRecorded: (note: RecordedVoiceNote) => void;
  onError: (msg: string) => void;
  onRecordingChange?: (recording: boolean) => void;
}

export function VoiceRecorder({ onRecorded, onError, onRecordingChange }: VoiceRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const samplesRef = useRef<number[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);

  const cleanup = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    timerRef.current = null;
    rafRef.current = null;
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setRecording(false);
    setElapsed(0);
    onRecordingChange?.(false);
  }, [onRecordingChange]);

  useEffect(() => cleanup, [cleanup]);

  const start = async () => {
    if (recording || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      onError("Mic unavailable");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      samplesRef.current = [];
      cancelledRef.current = false;
      startedAtRef.current = performance.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const dur = Math.max(0.5, (performance.now() - startedAtRef.current) / 1000);
        const rawMime = (recorder.mimeType || mimeType || "audio/webm").split(";", 1)[0];
        const ext = rawMime.includes("mp4") ? "m4a" : rawMime.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(chunksRef.current, { type: rawMime });
        const waveform = downsampleWaveform(samplesRef.current);
        const cancelled = cancelledRef.current;
        cleanup();
        if (!cancelled && blob.size > 0) {
          onRecorded({
            file: new File([blob], `voice-${Date.now()}.${ext}`, { type: rawMime }),
            durationSeconds: Math.round(dur * 10) / 10,
            waveform,
          });
        }
      };

      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const sample = () => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          samplesRef.current.push(Math.round((sum / data.length / 255) * 140));
          rafRef.current = window.requestAnimationFrame(sample);
        };
        rafRef.current = window.requestAnimationFrame(sample);
      } catch {
        // Waveform fallback handled cleanly.
      }

      recorder.start();
      hapticLight();
      setRecording(true);
      onRecordingChange?.(true);
      timerRef.current = window.setInterval(() => {
        setElapsed((performance.now() - startedAtRef.current) / 1000);
      }, 200);
    } catch {
      cleanup();
      onError("Mic denied");
    }
  };

  const stop = (cancel: boolean) => {
    cancelledRef.current = cancel;
    if (cancel) hapticWarning();
    else hapticLight();
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      cleanup();
    }
  };

  if (recording) {
    return (
      <div className="flex items-center gap-1.5">
        <span className="tabular-nums flex h-10 items-center gap-1.5 rounded-full border border-danger/40 bg-danger/15 px-3 text-xs font-semibold text-danger">
          <span className="animate-dot-pulse h-2 w-2 rounded-full bg-danger" />
          {formatDuration(elapsed)}
        </span>
        <button
          type="button"
          onClick={() => stop(true)}
          aria-label="Cancel recording"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-glass-border bg-glass text-ink-muted transition hover:text-danger active:scale-95"
        >
          <Trash2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => stop(false)}
          aria-label="Send voice"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-white transition active:scale-95"
        >
          <Square className="h-3.5 w-3.5 fill-white" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void start()}
      aria-label="Record voice"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hover active:scale-95"
    >
      <Mic className="h-4.5 w-4.5" />
    </button>
  );
}
