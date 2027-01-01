import { Check, Copy, ExternalLink } from "lucide-react";
import { Fragment, useState } from "react";
import { copyText } from "../../shared/clipboard";
import { hapticLight } from "../../shared/feedback/haptics";

const URL_RE = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

function safeHostname(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.hostname;
  } catch {
    return null;
  }
}

interface LinkifiedTextProps {
  text: string;
  isOwn: boolean;
}

export function LinkifiedText({ text, isOwn }: LinkifiedTextProps) {
  const [copied, setCopied] = useState(false);
  const parts = text.split(URL_RE);
  const tokens: Array<{ key: string; value: string; isLink: boolean }> = [];
  let cursor = 0;
  for (const part of parts) {
    const isLink = Boolean(/^https?:\/\//i.test(part) && safeHostname(part));
    tokens.push({ key: `${cursor}:${part.length}`, value: part, isLink });
    cursor += part.length;
  }
  const firstUrl = tokens.find((t) => t.isLink)?.value;
  const hostname = firstUrl ? safeHostname(firstUrl) : null;

  const handleCopy = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (!firstUrl) return;
    hapticLight();
    const ok = await copyText(firstUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="break-words whitespace-pre-wrap">
        {tokens.map((tok) => {
          if (!tok.isLink) {
            return <Fragment key={tok.key}>{tok.value}</Fragment>;
          }
          return (
            <a
              key={tok.key}
              href={tok.value}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className={`underline underline-offset-2 ${isOwn ? "text-white" : "text-accent"}`}
            >
              {tok.value}
            </a>
          );
        })}
      </div>

      {firstUrl && hostname && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
            isOwn
              ? "border-white/25 bg-white/10 text-white"
              : "border-glass-border bg-canvas/55 text-ink"
          }`}
        >
          <span className="truncate text-[11px] font-medium">{hostname}</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={(e) => void handleCopy(e)}
              aria-label="Copy link"
              className="flex h-6 w-6 items-center justify-center rounded-full opacity-85 transition hover:opacity-100 active:scale-95"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            </button>
            <a
              href={firstUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label="Open link"
              className="flex h-6 w-6 items-center justify-center rounded-full opacity-85 transition hover:opacity-100 active:scale-95"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
