interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) {
    return null;
  }
  return (
    <div className="pointer-events-none fixed top-16 left-1/2 z-[70] w-full max-w-[360px] -translate-x-1/2 px-4">
      <div className="glass-strong animate-modal-in mx-auto w-fit rounded-full px-4 py-2 text-center text-xs font-medium text-ink shadow-lg">
        {message}
      </div>
    </div>
  );
}
