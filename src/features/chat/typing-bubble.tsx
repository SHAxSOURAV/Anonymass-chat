export function TypingBubble() {
  return (
    <div className="animate-msg-in flex justify-start">
      <div className="glass-surface flex items-center gap-1 rounded-2xl rounded-bl-md px-4 py-3">
        <span
          className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-ink-muted"
          style={{ animationDelay: "0ms" }}
        />
        <span
          className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-ink-muted"
          style={{ animationDelay: "160ms" }}
        />
        <span
          className="animate-typing-dot h-1.5 w-1.5 rounded-full bg-ink-muted"
          style={{ animationDelay: "320ms" }}
        />
      </div>
    </div>
  );
}
