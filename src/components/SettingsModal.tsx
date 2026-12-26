import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api, errorMessage } from "../lib/api";
import { PROVIDER_ORDER, PROVIDERS } from "../lib/providers";
import type { AiSettings, BarEdge, BarSize, GeneralSettings, MonitorInfo, Provider } from "../lib/types";
import { CalendarIcon, CalendarPage } from "./Calendar";
import { Cleanup } from "./Cleanup";
import { WallpaperPage } from "./Wallpaper";
import murphyPortrait from "../vendor/murphy/idle-1.png";
import { Rover } from "./bar/Rover";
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
  SettingCard,
  SettingGroup,
  SizeIcon,
  SparkIcon,
  TextBox,
  ToggleSwitch,
} from "./fluent";

interface SettingsModalProps {
  initialPage?: Page;
  onClose: () => void;
  onNotify: (message: string) => void;
}

const KEYCHAIN_NAME = navigator.userAgent.includes("Windows")
  ? "Windows Credential Manager"
  : navigator.userAgent.includes("Mac")
    ? "macOS Keychain"
    : "your system keyring";

type Page = "general" | "bar" | "wallpaper" | "ai" | "calendar";
const PAGES: { id: Page; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <GeneralIcon /> },
  { id: "bar", label: "Bar", icon: <BarIcon /> },
  { id: "wallpaper", label: "Wallpaper", icon: <MonitorIcon /> },
  { id: "calendar", label: "Calendar", icon: <CalendarIcon /> },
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

export function SettingsModal({ onClose, onNotify, initialPage = "general" }: SettingsModalProps) {
  const [page, setPage] = useState<Page>(initialPage);
  const [general, setGeneral] = useState<GeneralSettings | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [keys, setKeys] = useState<Record<Provider, boolean> | null>(null);
  const [keychainError, setKeychainError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!ai) {
      setAiError(null);
      void api.getAiSettings().then((view) => {
        if (cancelled) return;
        setAi(view.settings);
        setKeys(view.keys);
        setKeychainError(view.keychainError);
      }).catch((err) => { if (!cancelled) setAiError(errorMessage(err)); });
    }
    if (!general) {
      setGeneralError(null);
      void api.getGeneralSettings().then((g) => { if (!cancelled) setGeneral(g); })
        .catch((err) => { if (!cancelled) setGeneralError(errorMessage(err)); });
    }
    void api.listMonitors().then((m) => { if (!cancelled) setMonitors(m); }).catch(() => {});
    rootRef.current?.focus();
    return () => { cancelled = true; };
  }, [attempt]);

  const loadError = page === "ai" ? aiError : generalError;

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
    <div ref={rootRef} tabIndex={-1} onKeyDown={onKeyDown} role="dialog" aria-modal="true" aria-label="Settings" className="absolute inset-0 z-20 outline-none">
      <div className="glass-sheet settings-sheet flex h-full w-full overflow-hidden font-sans text-zinc-100">
        {/* ── Navigation rail ── */}
        <nav className="glass-divider flex w-[178px] shrink-0 flex-col border-r bg-(--glass-fill-press) px-2.5 pb-3 pt-3">
          <div className="mb-3 flex h-9 items-center gap-2.5 px-2.5" data-tauri-drag-region>
            <Logo className="h-[18px] w-[18px]" />
            <span className="text-[12px] font-medium text-zinc-300">Settings</span>
          </div>
          <div className="relative flex flex-col gap-1">
            {/* Glass highlight that springs to the active page. */}
            <span
              aria-hidden
              className="glass-pill h-9 rounded-lg transition-transform duration-[460ms] ease-spring"
              style={{ transform: `translateY(${pageIndex * NAV_STEP}px)` }}
            />
            {PAGES.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-current={page === p.id ? "page" : undefined}
                onClick={() => { if (p.id !== page) setPage(p.id); }}
                className={`glass-hover relative flex h-9 items-center gap-3.5 rounded-lg px-3 text-left text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${
                  page === p.id ? "font-medium text-zinc-50" : "text-zinc-300 hover:bg-(--glass-fill) active:text-zinc-400"
                }`}
              >
                {p.icon}
                {p.label}
              </button>
            ))}
          </div>
        </nav>

        {/* ── Content ── */}
        <main className="relative flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center justify-between pl-6 pr-4" data-tauri-drag-region>
            <h1 key={page} className="anim-fade text-[22px] font-semibold leading-none tracking-[-0.02em] text-zinc-50">
              {PAGES[pageIndex]?.label}
            </h1>
            <div className="flex items-center gap-3">
              <SavedIndicator savedAt={savedAt} />
              <button
                type="button"
                aria-label="Close settings"
                data-tip="Close (Esc)"
                onClick={onClose}
                className="glass-hover glass-lift flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 hover:bg-(--glass-fill-hover) active:bg-(--glass-fill-press)"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          <div key={page} className="scroll-fluent min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-6 pb-5">
            {error && (
              <div className="mb-3">
                <InfoBar tone="error">{error}</InfoBar>
              </div>
            )}
            {page === "wallpaper" ? <WallpaperPage /> : page === "calendar" ? <CalendarPage /> : loadError ? (
              <InfoBar tone="error">
                {loadError}
                <button className="ml-3 underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
              </InfoBar>
            ) : (page === "ai" ? !ai || !keys : !general) ? (
              <div className="flex flex-col gap-1">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="glass-panel h-[66px] animate-pulse rounded-xl" />
                ))}
              </div>
            ) : (
              <div className="anim-rise flex flex-col gap-4">
                {page === "general" && general && <GeneralPage general={general} onChange={updateGeneral} />}
                {page === "bar" && general && <BarPage general={general} monitors={monitors} onChange={updateGeneral} />}
                {page === "ai" && ai && keys && (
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
      <span className="text-success">✓</span> Saved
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
    const n = limit.trim() ? Math.round(Number(limit)) : general.historyLimit;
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
          description="Keep 50 to 50,000 clips. Pinned clips are always kept."
        >
          <TextBox
            type="number"
            min={50}
            max={50000}
            step={1}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={commitLimit}
            onKeyDown={(e) => e.key === "Enter" && commitLimit()}
            aria-label="History size"
            className="w-28 text-right tabular-nums"
          />
        </SettingCard>
      </SettingGroup>

      <Cleanup />
      <SettingGroup title="Privacy">
        <SettingCard
          icon={<EyeOffIcon />}
          title="Hide from screen capture"
          description="Hide DevClip in screenshots, recordings and screen shares."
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
        label: `${m.primary ? "Primary" : "Display"} ${i + 1} · ${m.width}×${m.height}`,
      })),
  ];

  return (
    <>
      <SettingGroup>
        <SettingCard
          icon={<BarIcon />}
          title="Show the DevClip bar"
          description="Reserve space for quick actions along the screen edge."
        >
          <ToggleSwitch label="Show the bar" checked={general.barEnabled} onChange={(barEnabled) => onChange({ barEnabled })} />
        </SettingCard>
      </SettingGroup>

      <SettingGroup title="Companion">
        <SettingCard icon={general.companion === "rover" ? <Rover horizontal portrait /> : <img src={murphyPortrait} alt="" className="h-8 max-w-none" />}
          title="Show a companion" disabled={off}
          description={general.companion === "rover" ? "Rover fetches paper planes when you copy." : "Murphy gives you a paw when you copy. Tap empty space to call him over."}>
          <ToggleSwitch label="Show a companion" checked={general.barPet} onChange={(barPet) => onChange({ barPet })} />
        </SettingCard>
        {general.barPet && <SettingCard title="Character" disabled={off}>
          <ComboBox<GeneralSettings["companion"]> label="Character" value={general.companion}
            options={[{value:"murphy", label:"Murphy · Labrador"}, {value:"rover", label:"Rover · Golden puppy"}]}
            onChange={companion => onChange({companion})} width={224} disabled={off} />
        </SettingCard>}
      </SettingGroup>

      <SettingGroup title="Layout">
        <SettingCard icon={<PositionIcon />} title="Position" disabled={off}>
          <ComboBox
            label="Bar position" width={240}
            value={general.barEdge}
            options={EDGE_OPTIONS}
            onChange={(barEdge) => onChange({ barEdge })}
            disabled={off}
          />
        </SettingCard>
        <SettingCard icon={<SizeIcon />} title="Size" disabled={off}>
          <ComboBox
            label="Bar size" width={240}
            value={general.barSize}
            options={SIZE_OPTIONS}
            onChange={(barSize) => onChange({ barSize })}
            disabled={off}
          />
        </SettingCard>
        <SettingCard icon={<MonitorIcon />} title="Display" disabled={off}>
          <ComboBox
            label="Bar display"
            value={general.barMonitor ?? ""}
            options={monitorOptions}
            onChange={(v) => onChange({ barMonitor: v || null })}
            disabled={off}
            width={240}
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
    if (provider === active) return;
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
      onNotify(info.label + " API key removed");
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
      const models = [...new Set(await api.testAiProvider(active))];
      setTests((t) => ({ ...t, [active]: { status: "ok", models } }));
    } catch (err) {
      setTests((t) => ({ ...t, [active]: { status: "error", message: errorMessage(err) } }));
    }
  };

  const model = ai.models[active] ?? "";
  const models = test.status === "ok" ? test.models : [];
  const options = models.length ? models : info.suggestions;
  const modelMissing = test.status === "ok" && models.length > 0 && !models.includes(model.trim());

  return (
    <>
      <SettingGroup>
        <SettingCard icon={<SparkIcon />} title="Provider" description={info.blurb}>
          <ComboBox<Provider>
            label="AI provider"
            value={active}
            options={PROVIDER_ORDER.map((value) => ({
              value,
              label: PROVIDERS[value].label + (keys[value] ? " · Key saved" : ""),
            }))}
            width={240}
            onChange={select}
          />
        </SettingCard>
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
                  className="flex-1 font-sans"
                />
                <FluentButton accent onClick={() => void saveKey()} disabled={!keyInput.trim()}>
                  Save
                </FluentButton>
              </div>
              {keyInput && !keyInput.trim().startsWith(info.keyPrefix) && (
                <span className="anim-rise text-[12px] text-caution/80">
                  {info.label} keys usually start with “{info.keyPrefix}”.
                </span>
              )}
              {keychainError && <span className="text-[12px] text-critical">{keychainError}</span>}
            </div>
          }
        >
          {keys[active] ? (
            <>
              <Badge tone="success">✓ Saved</Badge>
              <FluentButton onClick={() => void removeKey()}>Remove</FluentButton>
            </>
          ) : null}
        </SettingCard>

        <SettingCard
          icon={<CubeIcon />}
          title="Model"
          description={models.length ? "Choose a model or type a custom ID." : "Test your saved key to list available models."}
          footer={
            test.status === "idle" ? undefined : (
              <div className="anim-rise text-[12px] [overflow-wrap:anywhere]">
                {test.status === "testing" && <span className="text-zinc-400">Checking your key…</span>}
                {test.status === "ok" &&
                  (modelMissing ? (
                    <span className="text-caution/90">Current ID not listed. Choose from {models.length} available models.</span>
                  ) : (
                    <span className="text-success-text">
                      ✓ Connected — {models.length} model{models.length === 1 ? "" : "s"} available
                    </span>
                  ))}
                {test.status === "error" && <span className="text-critical">{test.message}</span>}
              </div>
            )
          }
        >
          <ComboBox<string>
            key={active}
            editable
            label="Model"
            width={270}
            value={model}
            options={options.map((id) => ({ value: id, label: id }))}
            onChange={(id) => onChange({ models: { ...ai.models, [active]: id } })}
          />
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
