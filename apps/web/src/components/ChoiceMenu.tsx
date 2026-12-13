import React, { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';

interface Props {
  label: string;
  options: string[];
  value: string;
  onChoose: (value: string) => void;
  className: string;
  children: React.ReactNode;
  swatches?: boolean;
}

export function ChoiceMenu({ label, options, value, onChoose, className, children, swatches }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return <div className={className} ref={root}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button type="button" ref={trigger} aria-label={label} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? id : undefined}
      className={swatches ? 'bottom-nav-tab' : 'catalog-trigger'}
      onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault();
          setOpen(true);
        }
      }}>{children}</button>
    {open && <div className="choice-menu" id={id} role="menu" aria-label={label}
      onKeyDown={event => {
        if (event.key === 'Tab') { setOpen(false); return; }
        if (event.key === 'Escape') { event.preventDefault(); close(); return; }
        const items = Array.from(event.currentTarget.querySelectorAll('button'));
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const target = { ArrowDown: (i + 1) % items.length, ArrowUp: (i + items.length - 1) % items.length,
          Home: 0, End: items.length - 1 }[event.key];
        if (target !== undefined) { event.preventDefault(); items[target].focus(); }
      }}>
      {options.map(option => <button type="button" role="menuitemradio" aria-checked={value === option}
        key={option} tabIndex={-1} onClick={() => { onChoose(option); close(); }}>
        {swatches && <span aria-hidden="true" className="theme-sample" data-theme={option} />}
        {option}
        {value === option && <Check size={16} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}
