"use client";

/* Small form controls used in every simulation's control panel. */

import type { ReactNode } from "react";

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange(v: number): void;
  format?(v: number): string;
  hint?: string;
}) {
  return (
    <label className="al-slider">
      <span className="al-slider__top">
        <span>{label}</span>
        <b>{format ? format(value) : value}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={e => onChange(Number(e.target.value))}
      />
      {hint && <span className="al-slider__hint">{hint}</span>}
    </label>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="al-toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="al-toggle__track" aria-hidden />
      <span>{label}</span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  // NoInfer: T comes from `value` (the state's type), not the option literals
  options: { value: NoInfer<T>; label: string }[];
  onChange(v: NoInfer<T>): void;
  label?: string;
}) {
  return (
    <div className="al-seg-wrap">
      {label && <span className="al-seg-label">{label}</span>}
      <div className="al-seg" role="radiogroup">
        {options.map(o => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={o.value === value ? "is-on" : ""}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Btn({
  children,
  onClick,
  variant = "plain",
  disabled,
  title,
}: {
  children: ReactNode;
  onClick(): void;
  variant?: "plain" | "gold" | "dark" | "danger";
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button type="button" className={`al-btn al-btn--${variant}`} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="al-group">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

/** On-screen arrow pad for driving on phones and tablets. */
export function DrivePad({ keys }: { keys: React.MutableRefObject<Record<string, boolean>> }) {
  const bind = (k: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      keys.current[k] = true;
    },
    onPointerUp: () => (keys.current[k] = false),
    onPointerCancel: () => (keys.current[k] = false),
    onPointerLeave: () => (keys.current[k] = false),
  });
  return (
    <div className="al-pad" aria-label="Drive controls">
      <button type="button" className="al-pad__u" {...bind("ArrowUp")} aria-label="Forward">▲</button>
      <button type="button" className="al-pad__l" {...bind("ArrowLeft")} aria-label="Turn left">◀</button>
      <button type="button" className="al-pad__d" {...bind("ArrowDown")} aria-label="Reverse">▼</button>
      <button type="button" className="al-pad__r" {...bind("ArrowRight")} aria-label="Turn right">▶</button>
    </div>
  );
}
