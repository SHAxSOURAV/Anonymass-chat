import { Camera, Image as ImageIcon, SendHorizontal, X } from "lucide-react";
import { type ChangeEvent, type KeyboardEvent, useRef, useState } from "react";
import { hapticLight, hapticSelection } from "../../shared/feedback/haptics";
import type { ReplyRef } from "../../shared/types";
import { type RecordedVoiceNote, VoiceRecorder } from "../media/voice-recorder";

interface ChatComposerProps {
  replyTo: ReplyRef | null;
  onCancelReply: () => void;
  onSendText: (text: string) => void;
  onSelectMediaFiles: (files: File[]) => void;
  onSendVoiceNote: (note: RecordedVoiceNote) => void;
  onTyping: () => void;
  onStopTyping: () => void;
  onInputFocus: () => void;
  onNotify: (msg: string) => void;
}

export function ChatComposer({
  replyTo,
  onCancelReply,
  onSendText,
  onSelectMediaFiles,
  onSendVoiceNote,
  onTyping,
  onStopTyping,
  onInputFocus,
  onNotify,
}: ChatComposerProps) {
  const [text, setText] = useState("");
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const cameraPhotoRef = useRef<HTMLInputElement | null>(null);
  const cameraVideoRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const resizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 108)}px`;
  };

  const handleSubmit = () => {
    const cleaned = text.trim();
    if (!cleaned) return;
    onStopTyping();
    onSendText(cleaned);
    setText("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    setCameraMenuOpen(false);
    if (list.length > 0) {
      onSelectMediaFiles(list);
    }
  };

  return (
    <div className="glass-strong relative z-20 shrink-0 border-x-0 border-b-0 px-2.5 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))]">
      <input
        ref={cameraPhotoRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={cameraVideoRef}
        type="file"
        accept="video/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />

      {replyTo && (
        <div className="animate-msg-in mb-2 flex items-center justify-between gap-2 rounded-2xl border border-glass-border bg-canvas/65 px-3 py-1.5">
          <div className="min-w-0 flex-1 border-l-2 border-accent pl-2.5">
            <p className="truncate text-[11px] font-semibold text-accent">{replyTo.sender_name}</p>
            <p className="truncate text-[11px] text-ink-muted">
              {replyTo.preview || (replyTo.type === "text" ? "Message" : replyTo.type)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              hapticLight();
              onCancelReply();
            }}
            aria-label="Cancel reply"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {cameraMenuOpen && (
        <div className="glass-strong animate-modal-in absolute bottom-full left-2.5 mb-2 flex gap-1.5 rounded-2xl p-1.5 shadow-xl">
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setCameraMenuOpen(false);
              cameraPhotoRef.current?.click();
            }}
            className="rounded-xl px-3.5 py-2 text-xs font-medium text-ink transition hover:bg-glass active:scale-95"
          >
            Photo
          </button>
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setCameraMenuOpen(false);
              cameraVideoRef.current?.click();
            }}
            className="rounded-xl px-3.5 py-2 text-xs font-medium text-ink transition hover:bg-glass active:scale-95"
          >
            Video
          </button>
        </div>
      )}

      <div className="flex items-end gap-1.5">
        {!isRecording && (
          <>
            <button
              type="button"
              onClick={() => {
                hapticLight();
                setCameraMenuOpen((prev) => !prev);
              }}
              aria-label="Camera"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
            >
              <Camera className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                hapticLight();
                setCameraMenuOpen(false);
                galleryInputRef.current?.click();
              }}
              aria-label="Gallery"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
            >
              <ImageIcon className="h-5 w-5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              maxLength={2000}
              placeholder="Message"
              onChange={(e) => {
                setText(e.target.value);
                resizeTextarea(e.target);
                if (e.target.value.trim()) onTyping();
                else onStopTyping();
              }}
              onFocus={() => {
                setCameraMenuOpen(false);
                onInputFocus();
              }}
              onKeyDown={handleKeyDown}
              className="no-scrollbar max-h-[108px] min-h-[40px] flex-1 resize-none rounded-3xl border border-glass-border bg-canvas/75 px-4 py-2.5 text-[14.5px] leading-snug text-ink placeholder:text-ink-subtle outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-ring"
            />
          </>
        )}

        {isRecording && <div className="flex-1" />}

        {text.trim() ? (
          <button
            type="button"
            onClick={handleSubmit}
            aria-label="Send message"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-white transition hover:bg-accent-hover active:scale-95"
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        ) : (
          <VoiceRecorder
            onRecorded={onSendVoiceNote}
            onError={onNotify}
            onRecordingChange={setIsRecording}
          />
        )}
      </div>
    </div>
  );
}
