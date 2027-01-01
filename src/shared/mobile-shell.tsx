import type { ReactNode } from "react";
import { useVisualViewport } from "./use-visual-viewport";

interface MobileShellProps {
  children: ReactNode;
}

export function MobileShell({ children }: MobileShellProps) {
  useVisualViewport();

  return (
    <div
      className="fixed inset-x-0 flex w-full items-center justify-center overflow-hidden bg-canvas-deep"
      style={{
        top: "var(--app-offset-top, 0px)",
        height: "var(--app-height, 100dvh)",
        maxHeight: "100%",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-60"
        style={{
          background:
            "radial-gradient(circle at 22% 18%, rgba(99, 102, 241, 0.22), transparent 42%), radial-gradient(circle at 80% 84%, rgba(99, 102, 241, 0.14), transparent 46%)",
        }}
      />
      <main className="relative flex h-full w-full max-w-[430px] flex-col overflow-hidden bg-canvas sm:border-x sm:border-glass-border sm:shadow-2xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-56 w-80 -translate-x-1/2 rounded-full bg-accent-soft blur-3xl"
        />
        <div className="relative z-10 flex h-full w-full flex-col overflow-hidden">{children}</div>
      </main>
    </div>
  );
}
