import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DB, Op, Row, applyOps } from './lib/ops';

interface Store {
  db: DB;
  user: string;
  setUser: (u: string) => void;
  apply: (ops: Op[]) => Promise<void>;
  reload: () => Promise<void>;
  list: (name: string) => string[];
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('store not ready');
  return s;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [user, setUserState] = useState(() => {
    try {
      return localStorage.getItem('user') ?? '';
    } catch {
      return '';
    }
  });

  const reload = useCallback(async () => {
    try {
      const r = await fetch('/api/db');
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      setDb(j);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    reload();
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  const setUser = useCallback((u: string) => {
    setUserState(u);
    try {
      localStorage.setItem('user', u);
    } catch {
      /* private mode */
    }
  }, []);

  const apply = useCallback(
    async (ops: Op[]) => {
      if (!ops.length) return;
      const at = new Date().toISOString();
      setDb((cur) => (cur ? applyOps(cur, ops, user || 'unknown', at) : cur));
      try {
        const r = await fetch('/api/ops', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ops, user: user || 'unknown', at }),
        });
        if (!r.ok) throw new Error((await r.json()).error ?? r.statusText);
      } catch (e) {
        setError('Save failed, reloaded from disk: ' + String(e));
        await reload();
      }
    },
    [user, reload],
  );

  const value = useMemo<Store | null>(() => {
    if (!db) return null;
    const list = (name: string) => ((db.lists ?? []).find((l: Row) => l.id === name)?.values ?? []) as string[];
    return { db, user, setUser, apply, reload, list };
  }, [db, user, setUser, apply, reload]);

  if (!value) return <div className="page">{error ? <p className="error">{error}</p> : <p>Loading…</p>}</div>;
  return (
    <Ctx.Provider value={value}>
      {error && <div className="error banner">{error}</div>}
      {children}
    </Ctx.Provider>
  );
}
