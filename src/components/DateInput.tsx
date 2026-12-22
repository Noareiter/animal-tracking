import { useEffect, useState } from 'react';
import { fmt, parseDate } from '../lib/dates';

/**
 * Date field that always reads and types as dd-mm-yy, whatever the browser's
 * language. The calendar button opens the browser's own picker.
 * `onChange` gets the same shape as a normal input event; the value is YYYY-MM-DD.
 */
export function DateInput({ value, onChange }: { value: string; onChange: (e: { target: { value: string } }) => void }) {
  const [text, setText] = useState(fmt(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(fmt(value));
    setBad(false);
  }, [value]);

  const commit = () => {
    if (text.trim() === '') {
      setBad(false);
      if (value) onChange({ target: { value: '' } });
      return;
    }
    const iso = parseDate(text);
    setBad(!iso);
    if (iso && iso !== value) onChange({ target: { value: iso } });
    else if (iso) setText(fmt(iso));
  };

  return (
    <span className="date">
      <input
        type="text"
        inputMode="numeric"
        placeholder="dd-mm-yy"
        value={text}
        className={bad ? 'bad' : ''}
        title={bad ? 'Type the date as day-month-year, for example 22-12-26' : 'day-month-year'}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <span className="pick" title="Pick from a calendar">
        📅
        <input type="date" tabIndex={-1} aria-label="Pick a date" value={value || ''} onChange={(e) => onChange({ target: { value: e.target.value } })} />
      </span>
    </span>
  );
}
