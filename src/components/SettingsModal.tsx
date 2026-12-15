import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api, errorMessage } from "../lib/api";
import { PROVIDER_ORDER, PROVIDERS } from "../lib/providers";
import type { AiSettings, BarEdge, BarSize, GeneralSettings, MonitorInfo, Provider } from "../lib/types";
import { Logo } from "./bar/BarApp";
import {
  Badge,
  BarIcon,
  CloseIcon,
  ComboBox,
  CubeIcon,
  EyeOffIcon,
  FluentButton,
  GeneralIcon,
  HistoryIcon,
  InfoBar,
  KeyIcon,
  MonitorIcon,
  PositionIcon,
  RadioDot,
  SettingCard,
  SettingGroup,
  SizeIcon,
  SparkIcon,
  TextBox,
  ToggleSwitch,
} from "./fluent";

interface SettingsModalProps {
  onClose: () => void;
  onNotify: (message: string) => void;
}

const KEYCHAIN_NAME = navigator.userAgent.includes("Windows")
  ? "Windows Credential Manager"
  : navigator.userAgent.includes("Mac")
    ? "macOS Keychain"
    : "your system keyring";

type Page = "general" | "bar" | "ai";
const PAGES: { id: Page; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <GeneralIcon /> },
  { id: "bar", label: "Bar", icon: <BarIcon /> },
  { id: "ai", label: "AI", icon: <SparkIcon /> },
];
/** Nav item height + gap, used to slide the selection indicator. */
const NAV_STEP = 40;

const EDGE_OPTIONS: { value: BarEdge; label: string }[] = [
  { value: "bottom", label: "Bottom" },
  { value: "top", label: "Top" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
];
const SIZE_OPTIONS: { value: BarSize; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

type TestState = { status: "idle" | "testing" } | { status: "ok"; models: string[] } | { status: "error"; message: string };

/** Debounced auto-save, flushed on unmount so closing never loses a change. */
function useAutoSave<T>(value: T | null, save: (value: T) => Promise<unknown>, delay: number) {
  const pending = useRef<T | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const loaded = useRef(false);
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (value === null) return;
    if (!loaded.current) {
      loaded.current = true; // the initial load is not a change
      return;
    }
    pending.current = value;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const v = pending.current;
      pending.current = null;
      if (v !== null) void saveRef.current(v);
    }, delay);
  }, [value, delay]);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current !== null) void saveRef.current(pending.current);
    },
    [],
  );
}

export function SettingsModal({ onClose, onNotify }: SettingsModalProps) {
  const [page, setPage] = useState<Page>("general");
  const [general, setGeneral] = useState<GeneralSettings | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [keys, setKeys] = useState<Record<Provider, boolean> | null>(null);
  const [keychainError, setKeychainError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .getAiSettings()
      .then((view) => {
        setAi(view.settings);
        setKeys(view.keys);
        setKeychainError(view.keychainError);
      })
      .catch((err) => setError(errorMessage(err)));
    api.getGeneralSettings().then(setGeneral).catch((err) => setError(errorMessage(err)));
    api.listMonitors().then(setMonitors).catch(() => {});
    rootRef.current?.focus();
  }, []);

  const markSaved = useCallback(() => {
    setError(null);
    setSavedAt(Date.now());
  }, []);

  useAutoSave(
    general,
    (g) =>
      api
        .saveGeneralSettings(g)
        .then(markSaved)
        .catch((err) => setError(errorMessage(err))),
    250,
  );
  useAutoSave(
    ai,
    (a) =>
      api
        .saveAiSettings(a)
        .then(markSaved)
        .catch((err) => setError(errorMessage(err))),
    500,
  );

  const updateGeneral = (patch: Partial<GeneralSettings>) => setGeneral((g) => (g ? { ...g, ...patch } : g));
  const updateAi = (patch: Partial<AiSettings>) => setAi((a) => (a ? { ...a, ...patch } : a));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const pageIndex = PAGES.findIndex((p) => p.id === page);

  return (
    <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} className="anim-fade absolute inset-0 z-20 outline-none">
      <div className="anim-pop flex h-full w-full overflow-hidden bg-mica font-sans text-zinc-100">
        {/* ── Navigation rail ── */}
        <nav className="flex w-[200px] shrink-0 flex-col px-2 pb-3 pt-3">
          <div className="mb-4 flex items-center gap-2.5 px-2.5 pt-1" data-tauri-drag-region>
            <Logo className="h-[18px] w-[18px]" />
            <span className="text-[12px] text-zinc-300">DevClip Settings</span>
          </div>
          <div className="relative flex flex-col gap-1">
            <span
              aria-hidden
              className="absolute left-0 top-[10px] h-4 w-[3px] rounded-full bg-accent transition-transform duration-300 ease-fluent"
              style={{ transform: `translateY(${pageIndex * NAV_STEP}px)` }}
            />
            {PAGES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPage(p.id)}
                className={`flex h-9 items-center gap-3.5 rounded-[5px] px-3 text-left text-[13.5px] outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-white ${
                  page === p.id
                    ? "bg-white/[0.06] text-zinc-50"
                    : "text-zinc-300 hover:bg-white/[0.04] active:bg-white/[0.02] active:text-zinc-400"
                }`}
              >
                {p.icon}
                {p.label}
              </button>
            ))}
          </div>
          <div className="mt-auto px-3 text-[11px] leading-4 text-zinc-500">
            Changes apply instantly.
            <br />
            Esc to close.
          </div>
        </nav>

        {/* ── Content ── */}
        <main className="relative flex min-w-0 flex-1 flex-col">
          <header className="flex h-[68px] shrink-0 items-end justify-between pb-3 pl-6 pr-3" data-tauri-drag-region>
            <h1 key={page} className="anim-page text-[26px] font-semibold leading-none tracking-tight text-zinc-50">
              {PAGES[pageIndex]?.label}
            </h1>
            <div className="flex items-center gap-3 self-start pt-2">
              <SavedIndicator savedAt={savedAt} />
              <button
                type="button"
                title="Close (Esc)"
                onClick={onClose}
                className="flex h-8 w-10 items-center justify-center rounded-[5px] text-zinc-300 transition-colors hover:bg-white/[0.06] active:bg-white/[0.03]"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          <div className="scroll-fluent min-h-0 flex-1 overflow-y-auto pb-6 pl-6 pr-5">
            {error && (
              <div className="mb-3">
                <InfoBar tone="error">{error}</InfoBar>
              </div>
            )}
            {!general || !ai || !keys ? (
              <div className="flex flex-col gap-1">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-[66px] animate-pulse rounded-md bg-card/60" />
                ))}
              </div>
            ) : (
              <div key={page} className="anim-page flex flex-col gap-1">
                {page === "general" && <GeneralPage general={general} onChange={updateGeneral} />}
                {page === "bar" && <BarPage general={general} monitors={monitors} onChange={updateGeneral} />}
                {page === "ai" && (
                  <AiPage
                    ai={ai}
                    keys={keys}
                    keychainError={keychainError}
                    onChange={updateAi}
                    onKeys={setKeys}
                    onNotify={onNotify}
                    onError={setError}
                  />
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function SavedIndicator({ savedAt }: { savedAt: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!savedAt) return;
    setVisible(true);
    const t = window.setTimeout(() => setVisible(false), 1400);
    return () => window.clearTimeout(t);
  }, [savedAt]);
  return (
    <span
      className={`flex items-center gap-1.5 text-[12px] text-zinc-400 transition-opacity duration-300 ${visible ? "opacity-100" : "opacity-0"}`}
    >
      <span className="text-[#6ccb5f]">✓</span> Saved
    </span>
  );
}

// ───────────────────────── General ─────────────────────────

function GeneralPage({
  general,
  onChange,
}: {
  general: GeneralSettings;
  onChange: (patch: Partial<GeneralSettings>) => void;
}) {
  const [limit, setLimit] = useState(String(general.historyLimit));
  const commitLimit = () => {
    const n = Math.round(Number(limit));
    const clamped = Number.isFinite(n) ? Math.min(50000, Math.max(50, n)) : general.historyLimit;
    setLimit(String(clamped));
    if (clamped !== general.historyLimit) onChange({ historyLimit: clamped });
  };

  return (
    <>
      <SettingGroup title="Clipboard">
        <SettingCard
          icon={<HistoryIcon />}
          title="History size"
          description="Oldest clips are removed past this many. Pinned clips are always kept."
        >
          <TextBox
            type="number"
            min={50}
            max={50000}
            step={50}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={commitLimit}
            onKeyDown={(e) => e.key === "Enter" && commitLimit()}
            aria-label="History size"
            className="w-28 text-right tabular-nums"
          />
        </SettingCard>
      </SettingGroup>

      <SettingGroup title="Privacy">
        <SettingCard
          icon={<EyeOffIcon />}
          title="Hide from screen capture"
          description="DevClip windows appear blank in screenshots, recordings and screen shares."
        >
          <ToggleSwitch
            label="Hide from screen capture"
            checked={general.captureProtection}
            onChange={(captureProtection) => onChange({ captureProtection })}
          />
        </SettingCard>
        <InfoBar>Clips that password managers mark as private are never saved to history.</InfoBar>
      </SettingGroup>
    </>
  );
}

// ───────────────────────── Bar ─────────────────────────

function BarPage({
  general,
  monitors,
  onChange,
}: {
  general: GeneralSettings;
  monitors: MonitorInfo[];
  onChange: (patch: Partial<GeneralSettings>) => void;
}) {
  const off = !general.barEnabled;
  const monitorOptions = [
    { value: "", label: "Primary display" },
    ...monitors
      .filter((m) => m.name)
      .map((m, i) => ({
        value: m.name ?? "",
        label: `Display ${i + 1} · ${m.width}×${m.height}${m.primary ? " (primary)" : ""}`,
      })),
  ];

  return (
    <>
      <SettingGroup>
        <SettingCard
          icon={<BarIcon />}
          title="Show the DevClip bar"
          description="A slim strip on the edge of your screen. Windows keeps its space free, like the taskbar."
        >
          <ToggleSwitch label="Show the bar" checked={general.barEnabled} onChange={(barEnabled) => onChange({ barEnabled })} />
        </SettingCard>
      </SettingGroup>

      <SettingGroup title="Layout">
        <SettingCard icon={<PositionIcon />} title="Position" description="Which screen edge the bar docks to." disabled={off}>
          <ComboBox
            label="Bar position"
            value={general.barEdge}
            options={EDGE_OPTIONS}
            onChange={(barEdge) => onChange({ barEdge })}
            disabled={off}
          />
        </SettingCard>
        <SettingCard icon={<SizeIcon />} title="Size" description="Thickness of the bar and its clips." disabled={off}>
          <ComboBox
            label="Bar size"
            value={general.barSize}
            options={SIZE_OPTIONS}
            onChange={(barSize) => onChange({ barSize })}
            disabled={off}
          />
        </SettingCard>
        <SettingCard icon={<MonitorIcon />} title="Display" description="The monitor the bar appears on." disabled={off}>
          <ComboBox
            label="Bar display"
            value={general.barMonitor ?? ""}
            options={monitorOptions}
            onChange={(v) => onChange({ barMonitor: v || null })}
            disabled={off}
            width={220}
          />
        </SettingCard>
      </SettingGroup>
    </>
  );
}

// ───────────────────────── AI ─────────────────────────

function AiPage({
  ai,
  keys,
  keychainError,
  onChange,
  onKeys,
  onNotify,
  onError,
}: {
  ai: AiSettings;
  keys: Record<Provider, boolean>;
  keychainError: string | null;
  onChange: (patch: Partial<AiSettings>) => void;
  onKeys: (update: (k: Record<Provider, boolean> | null) => Record<Provider, boolean> | null) => void;
  onNotify: (message: string) => void;
  onError: (message: string | null) => void;
}) {
  const active = ai.provider;
  const info = PROVIDERS[active];
  const [keyInput, setKeyInput] = useState("");
  const [tests, setTests] = useState<Partial<Record<Provider, TestState>>>({});
  const test = tests[active] ?? { status: "idle" };

  const select = (provider: Provider) => {
    setKeyInput("");
    onChange({ provider });
  };

  const saveKey = async () => {
    if (!keyInput.trim()) return;
    try {
      onError(null);
      const { removedClips } = await api.setApiKey(active, keyInput);
      setKeyInput("");
      onKeys((k) => (k ? { ...k, [active]: true } : k));
      setTests((t) => ({ ...t, [active]: { status: "idle" } }));
      onNotify(
        removedClips > 0
          ? `Key saved. Removed ${removedClips} clip${removedClips === 1 ? "" : "s"} containing it from history.`
          : `${info.label} API key saved`,
      );
    } catch (err) {
      onError(errorMessage(err));
    }
  };

  const removeKey = async () => {
    try {
      await api.deleteApiKey(active);
      onKeys((k) => (k ? { ...k, [active]: false } : k));
      setTests((t) => ({ ...t, [active]: { status: "idle" } }));
    } catch (err) {
      onError(errorMessage(err));
    }
  };

  const runTest = async () => {
    setTests((t) => ({ ...t, [active]: { status: "testing" } }));
    try {
      // Persist the typed model first so the backend tests what's shown.
      await api.saveAiSettings(ai);
      const models = await api.testAiProvider(active);
      setTests((t) => ({ ...t, [active]: { status: "ok", models } }));
    } catch (err) {
      setTests((t) => ({ ...t, [active]: { status: "error", message: errorMessage(err) } }));
    }
  };

  const model = ai.models[active] ?? "";
  const models = test.status === "ok" ? test.models : [];
  const options = [...new Set([...info.suggestions, ...models])];
  const modelMissing = test.status === "ok" && models.length > 0 && !models.includes(model.trim());

  return (
    <>
      <SettingGroup title="Provider">
        <div role="radiogroup" aria-label="AI provider" className="overflow-hidden rounded-md border border-card-border bg-card">
          {PROVIDER_ORDER.map((p, i) => {
            const selected = p === active;
            return (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => select(p)}
                className={`group flex w-full items-center gap-4 px-4 py-3 text-left outline-none transition-colors duration-100 hover:bg-card-hover focus-visible:bg-card-hover ${
                  i > 0 ? "border-t border-black/30" : ""
                }`}
              >
                <RadioDot checked={selected} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] leading-5 text-zinc-100">{PROVIDERS[p].label}</span>
                  <span className="block text-[12px] leading-4 text-zinc-400">{PROVIDERS[p].blurb}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {PROVIDERS[p].free && <Badge tone="accent">Free tier</Badge>}
                  {keys[p] ? <Badge tone="success">✓ Key saved</Badge> : <Badge tone="neutral">No key</Badge>}
                </span>
              </button>
            );
          })}
        </div>
      </SettingGroup>

      <SettingGroup title={info.label}>
        <SettingCard
          icon={<KeyIcon />}
          title="API key"
          description={keys[active] ? `Stored securely in ${KEYCHAIN_NAME}.` : `Create a key at ${info.keyUrl}`}
          footer={
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <TextBox
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveKey();
                    }
                  }}
                  placeholder={keys[active] ? `Replace key (${info.keyPrefix}…)` : `Paste your ${info.label} key (${info.keyPrefix}…)`}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={`${info.label} API key`}
                  className="flex-1 font-mono"
                />
                <FluentButton accent onClick={() => void saveKey()} disabled={!keyInput.trim()}>
                  Save
                </FluentButton>
              </div>
              {keyInput && !keyInput.trim().startsWith(info.keyPrefix) && (
                <span className="anim-rise text-[12px] text-[#fce100]/80">
                  {info.label} keys usually start with “{info.keyPrefix}”.
                </span>
              )}
              {keychainError && <span className="text-[12px] text-[#ff99a4]">{keychainError}</span>}
            </div>
          }
        >
          {keys[active] ? (
            <>
              <Badge tone="success">✓ Saved</Badge>
              <FluentButton onClick={() => void removeKey()}>Remove</FluentButton>
            </>
          ) : (
            <Badge tone="neutral">Not set</Badge>
          )}
        </SettingCard>

        <SettingCard
          icon={<CubeIcon />}
          title="Model"
          description="Test checks your key and lists the models it can use."
          footer={
            test.status === "idle" ? undefined : (
              <div className="anim-rise text-[12px]">
                {test.status === "testing" && <span className="text-zinc-400">Checking your key…</span>}
                {test.status === "ok" &&
                  (modelMissing ? (
                    <span className="text-[#fce100]/90">Your key can't use “{model}”. Pick one from the list.</span>
                  ) : (
                    <span className="text-[#8fdb84]">
                      ✓ Connected — {models.length} model{models.length === 1 ? "" : "s"} available
                    </span>
                  ))}
                {test.status === "error" && <span className="text-[#ff99a4]">{test.message}</span>}
              </div>
            )
          }
        >
          <TextBox
            value={model}
            onChange={(e) => onChange({ models: { ...ai.models, [active]: e.target.value } })}
            list={`models-${active}`}
            spellCheck={false}
            aria-label="Model"
            className="w-56 font-mono text-[12.5px]"
          />
          <datalist id={`models-${active}`}>
            {options.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          <FluentButton onClick={() => void runTest()} disabled={test.status === "testing" || !keys[active]}>
            {test.status === "testing" ? "Testing…" : "Test"}
          </FluentButton>
        </SettingCard>
      </SettingGroup>

      <SettingGroup>
        <InfoBar>
          <span className="font-semibold">Secret Guard</span> masks API keys, tokens and passwords in your clips before
          anything is sent to {info.label}.
        </InfoBar>
      </SettingGroup>
    </>
  );
}
