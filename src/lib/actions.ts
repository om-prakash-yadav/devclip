import type { AiAction, ContentType } from "./types";

export interface ActionDef {
  id: AiAction;
  label: string;
  hint: string;
  /** Content types this action is most useful for; listed first when they match. */
  suggestedFor: ContentType[];
}

export const AI_ACTIONS: ActionDef[] = [
  {
    id: "explain_error",
    label: "Explain Error / Stack Trace",
    hint: "What happened, likely cause, and the fix",
    suggestedFor: ["error_log"],
  },
  {
    id: "json_to_typescript",
    label: "Convert JSON → TypeScript Interface",
    hint: "Exported interfaces with inferred optionals",
    suggestedFor: ["json"],
  },
  {
    id: "json_to_zod",
    label: "Convert JSON → Zod Schema",
    hint: "Schema plus inferred type",
    suggestedFor: ["json"],
  },
  {
    id: "format_sql",
    label: "Format & Optimize SQL",
    hint: "Readable query plus optimization notes",
    suggestedFor: ["sql"],
  },
  {
    id: "diff",
    label: "Compare / Diff Last 2 Copies",
    hint: "Uses your 2 marked clips, or the 2 most recent",
    suggestedFor: [],
  },
  {
    id: "custom",
    label: "Custom Prompt…",
    hint: "Ask anything about the selected clip(s)",
    suggestedFor: [],
  },
];

export function actionLabel(id: AiAction): string {
  return AI_ACTIONS.find((a) => a.id === id)?.label ?? "AI Action";
}

/** Actions ordered with the ones suggested for `type` first (stable otherwise). */
export function orderedActions(type: ContentType | undefined): ActionDef[] {
  if (!type) return AI_ACTIONS;
  const suggested = AI_ACTIONS.filter((a) => a.suggestedFor.includes(type));
  return [...suggested, ...AI_ACTIONS.filter((a) => !suggested.includes(a))];
}
