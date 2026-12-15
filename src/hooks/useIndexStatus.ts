import { useEffect, useState } from "react";
import { api, events } from "../lib/api";
import type { IndexStatus } from "../lib/types";

/** Live semantic-index status, refreshed whenever the backend reports progress. */
export function useIndexStatus(): IndexStatus | null {
  const [status, setStatus] = useState<IndexStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let queued = false;

    // Coalesce bursts of events (back-fill emits one per batch) into one request at a time.
    const refresh = async () => {
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      try {
        const next = await api.getIndexStatus();
        if (!cancelled) setStatus(next);
      } catch {
        // Status is informational; search keeps working without it.
      } finally {
        inFlight = false;
        if (queued && !cancelled) {
          queued = false;
          void refresh();
        }
      }
    };

    void refresh();
    const unlisteners = [
      events.onIndexStatus(() => void refresh()),
      events.onClipsChanged(() => void refresh()),
      events.onPaletteShown(() => void refresh()),
    ];
    return () => {
      cancelled = true;
      for (const p of unlisteners) void p.then((unlisten) => unlisten());
    };
  }, []);

  return status;
}
