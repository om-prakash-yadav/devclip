/**
 * Glass-styled controls for the Settings sheet: toggle switch, radio, combo
 * box, text box, buttons, setting cards and info bars. Surfaces use the
 * liquid-glass classes from index.css.
 */
import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

// ───────────────────────── Toggle switch ─────────────────────────

export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className={`flex items-center ${disabled ? "opacity-40" : ""}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`group relative h-[26px] w-[46px] shrink-0 rounded-full outline-none transition-[background-color,box-shadow] duration-300 ease-glide focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent ${
          checked
            ? "bg-accent shadow-[inset_0_1px_2px_rgba(0,0,0,0.15),0_0_14px_-2px_var(--color-accent)]"
            : "bg-(--glass-fill-hover) shadow-[inset_0_1px_2px_rgba(0,0,0,0.25),inset_0_0_0_1px_var(--glass-line)]"
        }`}
      >
        {/* A glossy knob that springs across and stretches while pressed. */}
        <span
          className={`absolute left-[2px] top-[2px] h-[22px] w-[22px] rounded-full bg-[#fff] bg-linear-to-b from-[#fff] to-[#f0f0f3] shadow-[0_2px_5px_rgba(0,0,0,0.3),0_0_0_0.5px_rgba(0,0,0,0.06)] transition-all duration-[420ms] ease-spring group-active:w-[27px] ${
            checked ? "translate-x-[20px] group-active:translate-x-[15px]" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

// ───────────────────────── Radio ─────────────────────────

export function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
        checked
          ? "border-accent bg-accent shadow-[0_0_10px_-2px_var(--color-accent)] group-hover:bg-accent-hover"
          : "border-zinc-400/60 bg-(--glass-fill) group-hover:bg-(--glass-fill-hover)"
      }`}
    >
      <span
        className={`rounded-full bg-[#fff] shadow-[0_1px_2px_rgba(0,0,0,0.3)] transition-all duration-300 ease-spring ${
          checked ? "h-2 w-2 group-active:h-1.5 group-active:w-1.5" : "h-0 w-0"
        }`}
      />
    </span>
  );
}

// ───────────────────────── Buttons ─────────────────────────

type ButtonProps = {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  accent?: boolean;
  title?: string;
  className?: string;
};

export function FluentButton({ children, onClick, disabled, accent, title, className = "" }: ButtonProps) {
  return (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`glass-hover glass-lift inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-default ${
        accent
          ? "bg-accent text-[#fff] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_4px_14px_-5px_var(--color-accent)] hover:bg-accent-hover active:bg-accent-press disabled:bg-(--glass-fill-hover) disabled:text-zinc-500 disabled:shadow-none"
          : "glass-panel text-zinc-100 hover:bg-(--glass-fill-hover) active:bg-(--glass-fill-press) disabled:text-zinc-500"
      } ${className}`}
    >
      {children}
    </button>
  );
}

// ───────────────────────── Text box ─────────────────────────

export function TextBox({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`selectable h-8 min-w-0 rounded-lg bg-(--glass-fill) px-3 text-[13px] text-zinc-100 shadow-[inset_0_1px_2px_rgba(0,0,0,0.18),inset_0_0_0_1px_var(--glass-line)] outline-none transition-[background-color,box-shadow] duration-200 placeholder:text-zinc-400 hover:bg-(--glass-fill-hover) focus:bg-(--glass-fill-hover) focus:shadow-[inset_0_0_0_1px_var(--color-accent),0_0_0_3px_color-mix(in_srgb,var(--color-accent)_30%,transparent)] disabled:opacity-40 ${className}`}
    />
  );
}

// ───────────────────────── Combo box ─────────────────────────

export interface ComboOption<T extends string> {
  value: T;
  label: string;
}

/** A dropdown that opens as an animated flyout, rendered in a portal so it
 *  is never clipped by scrolling containers. */
export function ComboBox<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  label,
  width = 180,
  editable = false,
}: {
  value: T;
  options: ComboOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
  width?: number;
  /** Allow a custom ID without filtering the choices by the current value. */
  editable?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; height: number; up: boolean } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const current = options[selectedIndex] ?? options[0];
  const toggle = () => {
    setHighlight(Math.max(0, selectedIndex));
    setOpen((o) => !o);
  };

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const r = anchorRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const desired = options.length * 36 + 10;
    const up = below < desired && above > below;
    const available = up ? above : below;
    const rows = Math.max(1, Math.floor((available - 10) / 36));
    const height = Math.min(desired, rows * 36 + 10);
    const menuWidth = Math.min(window.innerWidth - 16, Math.max(r.width, editable ? 380 : width));
    setPos({
      left: Math.max(8, Math.min(r.right - menuWidth, window.innerWidth - menuWidth - 8)),
      top: up ? r.top - height - 4 : r.bottom + 4,
      width: menuWidth, height, up,
    });
  }, [open, options.length, width, editable]);

  useLayoutEffect(() => {
    if (open && pos) listRef.current?.children[highlight]?.scrollIntoView({ block: "nearest" });
  }, [highlight, open, pos]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (listRef.current?.contains(e.target as Node) || anchorRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (!listRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("scroll", onScroll, true);
    const dismiss = () => setOpen(false);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
    (inputRef.current ?? buttonRef.current)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement | HTMLInputElement>) => {
    if (disabled) return;
    if (!open) {
      if ((!editable && (e.key === "Enter" || e.key === " ")) || e.key === "ArrowDown" || e.key === "F4") {
        e.preventDefault();
        toggle();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setHighlight(e.key === "Home" ? 0 : options.length - 1);
    } else if (e.key === "Enter" || (!editable && e.key === " ")) {
      e.preventDefault();
      choose(highlight);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={anchorRef} className="relative" style={{ width }}>
      {editable ? (
        <>
          <input
            ref={inputRef}
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? listId + "-" + highlight : undefined}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            value={value}
            data-tip={value}
            placeholder="Choose or type a model"
            onKeyDown={onKeyDown}
            onClick={() => { if (!open) toggle(); }}
            onChange={(e) => {
              setOpen(false);
              onChange(e.target.value as T);
            }}
            className="selectable glass-panel h-8 w-full rounded-lg pl-3 pr-9 font-sans text-[13px] text-zinc-100 outline-none focus:ring-2 focus:ring-accent/60"
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="Show available models"
            data-tip="Show available models"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { inputRef.current?.focus(); toggle(); }}
            className="absolute inset-y-0 right-0 grid w-8 place-items-center rounded-lg hover:bg-(--glass-fill-hover)"
          >
            <ChevronDown className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        </>
      ) : (
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? listId + "-" + highlight : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onKeyDown={onKeyDown}
        onClick={toggle}
        style={{ width }}
        className="glass-panel glass-hover group flex h-8 items-center justify-between gap-3 rounded-lg pl-3 pr-2.5 text-left text-[13px] text-zinc-100 outline-none hover:bg-(--glass-fill-hover) focus-visible:ring-2 focus-visible:ring-accent/60 active:bg-(--glass-fill-press) disabled:opacity-40"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-zinc-300 transition-transform duration-200 ease-fluent group-active:translate-y-0.5 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      )}
      {open &&
        pos &&
        createPortal(
          <div
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label={label}
            style={{ left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.height }}
            className={`glass-flyout scroll-fluent fixed z-50 overflow-y-auto overscroll-contain rounded-xl p-[5px] font-sans ${
              pos.up ? "anim-rise" : "anim-drop"
            }`}
          >
            {options.map((option, i) => {
              const selected = i === selectedIndex;
              return (
                <div
                  key={option.value}
                  id={listId + "-" + i}
                  role="option"
                  aria-selected={selected}
                  onMouseMove={() => setHighlight(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  className={`relative flex h-9 cursor-default items-center gap-2 rounded-lg pl-2 pr-3 text-[13px] transition-colors duration-100 ${
                    i === highlight
                      ? "bg-accent text-[#fff] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
                      : "text-zinc-100"
                  }`}
                >
                  <span className="w-4 shrink-0 text-center text-[11px]">{selected ? "✓" : ""}</span>
                  <span data-tip={option.label} className="truncate">{option.label}</span>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}

// ───────────────────────── Cards & layout ─────────────────────────

/** One settings row: icon, title, description, and a control on the right. */
export function SettingCard({
  icon,
  title,
  description,
  children,
  disabled = false,
  footer,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  /** Extra content below the row, inside the same card. */
  footer?: ReactNode;
}) {
  return (
    <div
      className={`settings-card rounded-xl ${
        disabled ? "pointer-events-none opacity-50" : ""
      }`}
    >
      <div className="flex min-h-[62px] items-center gap-3 px-4 py-3">
        {icon && <span className="flex h-5 w-5 shrink-0 items-center justify-center text-zinc-200">{icon}</span>}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] leading-5 text-zinc-100">{title}</div>
          {description && <div className="mt-0.5 text-[12px] leading-4 text-zinc-300 [overflow-wrap:anywhere]">{description}</div>}
        </div>
        {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
      </div>
      {footer && <div className="px-4 pb-3 pl-12">{footer}</div>}
    </div>
  );
}

export function SettingGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      {title && <h3 className="px-1 text-[13px] font-semibold text-zinc-200">{title}</h3>}
      {children}
    </section>
  );
}

export function InfoBar({
  tone = "info",
  children,
}: {
  tone?: "info" | "success" | "warning" | "error";
  children: ReactNode;
}) {
  const styles = {
    info: { box: "text-zinc-300 !px-1 !py-1", icon: "border border-current text-zinc-300", glyph: "i" },
    success: { box: "bg-success-bg/70 ring-1 ring-inset ring-success/20", icon: "bg-success text-zinc-950", glyph: "✓" },
    warning: { box: "bg-caution-bg/70 ring-1 ring-inset ring-caution/20", icon: "bg-caution text-zinc-950", glyph: "!" },
    error: { box: "bg-critical-bg/70 ring-1 ring-inset ring-critical/25", icon: "bg-critical text-zinc-950", glyph: "✕" },
  }[tone];
  return (
    <div className={`anim-rise flex items-start gap-3 rounded-xl px-4 py-3 text-[12.5px] text-zinc-200 ${styles.box}`}>
      <span
        className={`mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${styles.icon}`}
      >
        {styles.glyph}
      </span>
      <div className="min-w-0 flex-1 leading-[18px] [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

export function Badge({ tone, children }: { tone: "success" | "neutral" | "accent"; children: ReactNode }) {
  const cls = {
    success: "bg-success/15 text-success-text",
    neutral: "bg-(--glass-fill-hover) text-zinc-400",
    accent: "bg-accent/15 text-accent",
  }[tone];
  return <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium ${cls}`}>{children}</span>;
}

// ───────────────────────── Icons (Fluent-like line icons) ─────────────────────────

type IconProps = { className?: string };
const icon = (path: ReactNode) =>
  function Icon({ className = "h-[18px] w-[18px]" }: IconProps) {
    return (
      <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {path}
      </svg>
    );
  };

export const ChevronDown = icon(<path d="m5 7.5 5 5 5-5" strokeWidth="1.5" />);
export const CloseIcon = icon(<path d="m5 5 10 10M15 5 5 15" />);
export const GeneralIcon = icon(
  <>
    <circle cx="10" cy="10" r="2.5" />
    <path d="M10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1 4.7 4.7" />
  </>,
);
export const BarIcon = icon(
  <>
    <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
    <path d="M2.5 13h15M5 15h3" />
  </>,
);
export const SparkIcon = icon(
  <path d="M10 2.5 11.6 7.4 16.5 9 11.6 10.6 10 15.5 8.4 10.6 3.5 9 8.4 7.4zM15.5 14l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />,
);
export const HistoryIcon = icon(
  <>
    <path d="M3 10a7 7 0 1 0 2-4.9M3 3.5v3h3" />
    <path d="M10 6.5V10l2.5 1.5" />
  </>,
);
export const ShieldIcon = icon(<path d="M10 2.5 4 4.8v4.7c0 3.6 2.5 6.6 6 8 3.5-1.4 6-4.4 6-8V4.8zM7.5 10l1.8 1.8L13 8" />);
export const EyeOffIcon = icon(
  <>
    <path d="M3 3l14 14M8.3 8.4a2.4 2.4 0 0 0 3.3 3.3" />
    <path d="M6 5.9C4.4 7 3.2 8.4 2.5 10c1.4 3.2 4.3 5.5 7.5 5.5 1.4 0 2.8-.4 4-1.2M9 4.6c.3 0 .7-.1 1-.1 3.2 0 6.1 2.3 7.5 5.5-.4 1-1 1.8-1.7 2.6" />
  </>,
);
export const PositionIcon = icon(
  <>
    <rect x="3" y="3" width="14" height="14" rx="2" />
    <path d="M3 13.5h14" strokeWidth="2.5" />
  </>,
);
export const SizeIcon = icon(<path d="M3 7V3h4M17 7V3h-4M3 13v4h4M17 13v4h-4" />);
export const MonitorIcon = icon(
  <>
    <rect x="2.5" y="3.5" width="15" height="10" rx="1.5" />
    <path d="M7 17h6M10 13.5V17" />
  </>,
);
export const KeyIcon = icon(
  <>
    <circle cx="6.5" cy="13.5" r="3.5" />
    <path d="m9 11 7.5-7.5M14 6l2 2M12 8l1.5 1.5" />
  </>,
);
export const CubeIcon = icon(<path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6zM3.5 6 10 9.5 16.5 6M10 9.5v8" />);
export const CloudIcon = icon(<path d="M6 15.5h8.5a3.5 3.5 0 0 0 .5-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 6 15.5z" />);
