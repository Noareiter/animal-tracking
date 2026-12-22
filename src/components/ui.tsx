import { useEffect, type ReactNode } from 'react';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={wide ? { width: 820 } : undefined} role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={'f' + (wide ? ' wide' : '')}>
      {label}
      {children}
    </label>
  );
}

export function Status({ value }: { value: string | null }) {
  return <span className={'pill ' + (value ?? '')}>{value ?? '—'}</span>;
}

export const phaseClass = (phase: string | null | undefined) => 'ph-' + (phase ?? 'other').replace(/[^a-z]/g, '');

export const num = (v: string): number | null => (v.trim() === '' || isNaN(Number(v)) ? null : Number(v));
export const txt = (v: string): string | null => (v.trim() === '' ? null : v.trim());
export const pct = (v: number | null | undefined) => (v == null ? '' : Math.round(v * 100) + '%');
