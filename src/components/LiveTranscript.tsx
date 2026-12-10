import { MessageSquare } from "lucide-react";

export function LiveTranscript({
  interim,
  status,
  compact = false,
  emptyMessage = "…",
}: {
  interim: string;
  status: string;
  compact?: boolean;
  emptyMessage?: string;
}) {
  return (
    <div className={`w-full max-w-md mx-auto ${compact ? "min-h-0" : "mt-6 min-h-[64px]"}`}>
      <div
        className={
          compact
            ? "mobile-orb-status-row"
            : "text-center uppercase text-xs tracking-[0.3em] text-muted-foreground mb-2"
        }
      >
        {compact && <span className="mobile-orb-status-rule" aria-hidden="true" />}
        <span>{status}</span>
        {compact && <span className="mobile-orb-status-rule" aria-hidden="true" />}
      </div>
      <div
        role="status"
        aria-live="polite"
        className={
          compact
            ? "mobile-orb-conversation"
            : "glass rounded-xl px-4 py-3 text-center text-base text-foreground/90 min-h-[48px]"
        }
      >
        {compact && <MessageSquare className="mobile-orb-conversation-icon" aria-hidden="true" />}
        <span>{interim || <span className="text-muted-foreground/80">{emptyMessage}</span>}</span>
      </div>
    </div>
  );
}
