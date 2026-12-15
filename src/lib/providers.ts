import type { Provider } from "./types";

export interface ProviderInfo {
  label: string;
  /** Short description shown on the provider card. */
  blurb: string;
  /** Where to create a key. */
  keyUrl: string;
  /** Typical key prefix, for a gentle format hint. */
  keyPrefix: string;
  /** Suggested models (the Test button lists everything the key can use). */
  suggestions: string[];
  free: boolean;
}

export const PROVIDER_ORDER: Provider[] = ["groq", "openai", "anthropic", "gemini", "openrouter"];

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  groq: {
    label: "Groq",
    blurb: "Very fast. Free tier: 10 req/min, 100/day.",
    keyUrl: "console.groq.com/keys",
    keyPrefix: "gsk_",
    suggestions: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    free: true,
  },
  openai: {
    label: "OpenAI",
    blurb: "GPT models. Paid, billed per token.",
    keyUrl: "platform.openai.com/api-keys",
    keyPrefix: "sk-",
    suggestions: ["gpt-6.1-terra"],
    free: false,
  },
  anthropic: {
    label: "Anthropic",
    blurb: "Claude models. Paid, billed per token.",
    keyUrl: "console.anthropic.com/settings/keys",
    keyPrefix: "sk-ant-",
    suggestions: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    free: false,
  },
  gemini: {
    label: "Google Gemini",
    blurb: "Gemini models. Free tier available.",
    keyUrl: "aistudio.google.com/apikey",
    keyPrefix: "AIza",
    suggestions: ["gemini-3.8-flash"],
    free: true,
  },
  openrouter: {
    label: "OpenRouter",
    blurb: "One key, hundreds of models. Has free models.",
    keyUrl: "openrouter.ai/settings/keys",
    keyPrefix: "sk-or-",
    suggestions: ["openrouter/free"],
    free: true,
  },
};
