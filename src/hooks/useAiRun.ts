import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, events } from "../lib/api";
import type { AiAction, AiRequest, Provider } from "../lib/types";

export type AiRunStatus = "starting" | "streaming" | "done" | "error" | "cancelled";

export interface AiRun {
  requestId: string;
  action: AiAction;
  status: AiRunStatus;
  text: string;
  provider?: Provider;
  model?: string;
  notice?: string | null;
  maskedSecrets: number;
  error?: string;
}

/** Drives one AI request at a time and accumulates its streamed answer. */
export function useAiRun() {
  const [run, setRun] = useState<AiRun | null>(null);
  const activeId = useRef<string | null>(null);

  useEffect(() => {
    const unlisten = events.onAiStream((event) => {
      if (event.requestId !== activeId.current) return; // stale request
      setRun((prev) => {
        if (!prev || prev.requestId !== event.requestId) return prev;
        switch (event.kind) {
          case "started":
            return {
              ...prev,
              status: "streaming",
              text: "",
              provider: event.provider,
              model: event.model,
              notice: event.notice,
              maskedSecrets: event.maskedSecrets,
            };
          case "delta":
            return { ...prev, text: prev.text + event.text };
          case "done":
            return { ...prev, status: "done" };
          case "error":
            return { ...prev, status: "error", error: event.message };
          case "cancelled":
            return { ...prev, status: "cancelled" };
        }
      });
    });
    return () => void unlisten.then((f) => f());
  }, []);

  const cancel = useCallback(() => {
    const id = activeId.current;
    if (!id) return;
    activeId.current = null;
    void api.cancelAiAction(id);
    setRun((prev) => (prev && prev.status !== "done" && prev.status !== "error" ? { ...prev, status: "cancelled" } : prev));
  }, []);

  const start = useCallback(
    async (request: Omit<AiRequest, "requestId">) => {
      if (activeId.current) void api.cancelAiAction(activeId.current);
      const requestId = crypto.randomUUID();
      activeId.current = requestId;
      setRun({ requestId, action: request.action, status: "starting", text: "", maskedSecrets: 0 });
      try {
        await api.runAiAction({ ...request, requestId });
      } catch (err) {
        if (activeId.current === requestId) {
          setRun((prev) => (prev ? { ...prev, status: "error", error: errorMessage(err) } : prev));
        }
      }
    },
    [],
  );

  const reset = useCallback(() => {
    cancel();
    setRun(null);
  }, [cancel]);

  return { run, start, cancel, reset };
}
