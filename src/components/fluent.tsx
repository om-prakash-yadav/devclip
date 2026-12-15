/**
 * Windows 11 (Fluent) style controls for the Settings window: toggle switch,
 * radio, combo box, text box, buttons, setting cards and info bars.
 */
import {
  useEffect,
  useLayoutEffect,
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
    <div className={`flex items-center gap-3 ${disabled ? "opacity-40" : ""}`}>
      <span className="w-7 text-right text-[13px] text-zinc-200">{checked ? "On" : "Off"}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`group relative h-5 w-10 shrink-0 rounded-full border outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-card ${
          checked
            ? "border-accent bg-accent hover:border-accent-hover hover:bg-accent-hover active:bg-accent-press"
            : "border-zinc-400/80 bg-black/10 hover:bg-white/[0.06] active:bg-white/[0.04]"
        }`}
      >
        {/* The thumb grows on hover and stretches while pressed, like Windows 11. */}
        <span
          className={`absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full transition-all duration-200 ease-fluent-snap group-hover:h-[14px] group-hover:w-[14px] group-active:h-[14px] group-active:w-[17px] ${
            checked
              ? "left-[23px] bg-zinc-950 group-hover:left-[21px] group-active:left-[18px]"
              : "left-[3px] bg-zinc-300 group-hover:left-[2px] group-active:left-[2px]"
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
        checked ? "border-accent bg-accent group-hover:bg-accent-hover" : "border-zinc-400/80 bg-black/10 group-hover:bg-white/[0.06]"
      }`}
    >
      <span
        className={`rounded-full bg-zinc-950 transition-all duration-200 ease-fluent-snap ${
          checked ? "h-2 w-2 group-hover:h-2.5 group-hover:w-2.5 group-active:h-1.5 group-active:w-1.5" : "h-0 w-0"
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
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-[5px] px-3.5 text-[13px] outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-white disabled:cursor-default ${
        accent
          ? "bg-accent text-zinc-950 shadow-[inset_0_-1px_0_rgba(0,0,0,0.25)] hover:bg-accent-hover active:bg-accent-press active:text-zinc-800 disabled:bg-white/[0.08] disabled:text-zinc-500 disabled:shadow-none"
          : "border border-white/[0.07] border-b-white/[0.03] bg-white/[0.06] text-zinc-100 hover:bg-white/[0.085] active:bg-white/[0.03] active:text-zinc-300 disabled:text-zinc-500 disabled:hover:bg-white/[0.06]"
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
      className={`selectable h-8 min-w-0 rounded-[5px] border border-white/[0.07] border-b-white/40 bg-white/[0.06] px-2.5 text-[13px] text-zinc-100 outline-none transition-colors duration-100 placeholder:text-zinc-500 hover:bg-white/[0.085] focus:border-b-accent focus:bg-[#1c1c1c] focus:shadow-[inset_0_-1px_0_var(--color-accent)] disabled:opacity-40 ${className}`}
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
}: {
  value: T;
  options: ComboOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const current = options[selectedIndex];

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const r = buttonRef.current.getBoundingClientRect();
    const listHeight = options.length * 36 + 10;
    const up = r.bottom + 4 + listHeight > window.innerHeight - 8 && r.top - listHeight > 8;
    setPos({ left: r.left, top: up ? r.top - listHeight - 4 : r.bottom + 4, width: Math.max(r.width, width), up });
  }, [open, options.length, width]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (listRef.current?.contains(e.target as Node) || buttonRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (!listRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", () => setOpen(false), { once: true });
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "F4") {
        e.preventDefault();
        setHighlight(selectedIndex);
        setOpen(true);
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
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(highlight);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onKeyDown={onKeyDown}
        onClick={() => {
          setHighlight(selectedIndex);
          setOpen((o) => !o);
        }}
        style={{ minWidth: width }}
        className="group flex h-8 items-center justify-between gap-3 rounded-[5px] border border-white/[0.07] border-b-white/[0.03] bg-white/[0.06] pl-3 pr-2.5 text-left text-[13px] text-zinc-100 outline-none transition-colors duration-100 hover:bg-white/[0.085] focus-visible:ring-2 focus-visible:ring-white active:bg-white/[0.03] disabled:opacity-40 disabled:hover:bg-white/[0.06]"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-zinc-300 transition-transform duration-200 ease-fluent group-active:translate-y-0.5 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            aria-label={label}
            style={{ left: pos.left, top: pos.top, width: pos.width }}
            className={`fixed z-50 rounded-lg border border-black/50 bg-flyout p-[5px] font-sans shadow-[0_8px_24px_rgba(0,0,0,0.45)] ${
              pos.up ? "anim-rise" : "anim-drop"
            }`}
          >
            {options.map((option, i) => {
              const selected = i === selectedIndex;
              return (
                <div
                  key={option.value}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHighlight(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(i)}
                  className={`relative flex h-9 cursor-default items-center rounded-[5px] px-3 text-[13px] text-zinc-100 transition-colors duration-75 ${
                    i === highlight ? "bg-white/[0.07]" : selected ? "bg-white/[0.05]" : ""
                  }`}
                >
                  {selected && <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent" />}
                  {option.label}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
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
      className={`rounded-md border border-card-border bg-card transition-colors duration-100 hover:bg-card-hover ${
        disabled ? "pointer-events-none opacity-50" : ""
      }`}
    >
      <div className="flex min-h-[66px] items-center gap-4 px-4 py-3">
        {icon && <span className="flex h-5 w-5 shrink-0 items-center justify-center text-zinc-200">{icon}</span>}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] leading-5 text-zinc-100">{title}</div>
          {description && <div className="text-[12px] leading-4 text-zinc-400">{description}</div>}
        </div>
        {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
      </div>
      {footer && <div className="border-t border-black/30 px-4 py-3 pl-[52px]">{footer}</div>}
    </div>
  );
}

export function SettingGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      {title && <h3 className="mb-1 mt-3 text-[13.5px] font-semibold text-zinc-100 first:mt-0">{title}</h3>}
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
    info: { box: "bg-white/[0.04] border-white/[0.06]", icon: "bg-accent text-zinc-950", glyph: "i" },
    success: { box: "bg-[#393d1b] border-[#393d1b]", icon: "bg-[#6ccb5f] text-zinc-950", glyph: "✓" },
    warning: { box: "bg-[#433519] border-[#433519]", icon: "bg-[#fce100] text-zinc-950", glyph: "!" },
    error: { box: "bg-[#442726] border-[#442726]", icon: "bg-[#ff99a4] text-zinc-950", glyph: "✕" },
  }[tone];
  return (
    <div className={`anim-rise flex items-start gap-3 rounded-md border px-4 py-3 text-[12.5px] text-zinc-200 ${styles.box}`}>
      <span
        className={`mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${styles.icon}`}
      >
        {styles.glyph}
      </span>
      <div className="min-w-0 flex-1 leading-[18px]">{children}</div>
    </div>
  );
}

export function Badge({ tone, children }: { tone: "success" | "neutral" | "accent"; children: ReactNode }) {
  const cls = {
    success: "bg-[#6ccb5f]/15 text-[#8fdb84]",
    neutral: "bg-white/[0.06] text-zinc-400",
    accent: "bg-accent/15 text-accent",
  }[tone];
  return <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] font-medium ${cls}`}>{children}</span>;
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
