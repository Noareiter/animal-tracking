import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LOCAL } from './config';
import { linkError, loadChangelog, loadCloud, memberName, sendOps, supabase, uploadAll, watch } from './lib/cloud';
import { DB, Op, Row, applyOps } from './lib/ops';

interface Store {
  db: DB;
  /** Name written next to every change. Local mode: picked by hand. Shared mode: from the members list. */
  user: string;
  setUser: (u: string) => void;
  /** Resolves to true when the change was saved, false when it was refused (the screen is then reloaded). */
  apply: (ops: Op[]) => Promise<boolean>;
  reload: () => Promise<void>;
  list: (name: string) => string[];
  /** True when working on the shared database, false on this computer's file. */
  cloud: boolean;
  email: string | null;
  signOut: () => Promise<void>;
  /** The data including the full change log (fetched on request in shared mode). */
  fullDb: () => Promise<DB>;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('store not ready');
  return s;
}

async function readLocal(): Promise<DB> {
  const r = await fetch('/api/db');
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j;
}

type Phase = 'loading' | 'signed-out' | 'not-member' | 'ready';

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [email, setEmail] = useState<string | null>(null);
  const [user, setUserState] = useState(() => {
    try {
      return LOCAL ? localStorage.getItem('user') ?? '' : '';
    } catch {
      return '';
    }
  });
  const pending = useRef(0); // saves on their way to the server

  const reload = useCallback(async () => {
    try {
      setDb(LOCAL ? await readLocal() : await loadCloud());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // local mode: just read the file
  useEffect(() => {
    if (!LOCAL) return;
    reload().then(() => setPhase('ready'));
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  // shared mode: follow the sign-in state
  useEffect(() => {
    if (LOCAL) return;
    let alive = true;
    const enter = async (mail: string | null) => {
      if (!alive) return;
      setEmail(mail);
      if (!mail) return setPhase('signed-out');
      try {
        const name = await memberName(mail);
        if (!alive) return;
        if (!name) return setPhase('not-member');
        setUserState(name);
        await reload();
        if (alive) setPhase('ready');
      } catch (e) {
        setError(String(e));
        setPhase('signed-out');
      }
    };
    supabase.auth.getSession().then(({ data }) => {
      // the sign-in link leaves its tokens in the address; clear them so the pages' own #/routes work
      if (/access_token=|error=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#/');
      enter(data.session?.user.email ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') enter(null);
      if (event === 'SIGNED_IN' && session?.user.email && session.user.email !== email) enter(session.user.email);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  // shared mode: pick up other people's changes
  useEffect(() => {
    if (LOCAL || phase !== 'ready') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => pending.current === 0 && reload(), 500);
    };
    const stop = watch(soon);
    window.addEventListener('focus', soon);
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener('focus', soon);
    };
  }, [phase, reload]);

  const setUser = useCallback((u: string) => {
    if (!LOCAL) return;
    setUserState(u);
    try {
      localStorage.setItem('user', u);
    } catch {
      /* private mode */
    }
  }, []);

  const apply = useCallback(
    async (ops: Op[]) => {
      if (!ops.length) return true;
      const at = new Date().toISOString();
      setDb((cur) => (cur ? applyOps(cur, ops, user || 'unknown', at) : cur)); // show it at once
      pending.current++;
      try {
        if (LOCAL) {
          const r = await fetch('/api/ops', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ops, user: user || 'unknown', at }),
          });
          if (!r.ok) throw new Error((await r.json()).error ?? r.statusText);
        } else {
          await sendOps(ops);
        }
        pending.current--;
        return true;
      } catch (e) {
        pending.current--;
        setError('Not saved. The screen was reloaded with what is really stored. ' + String(e));
        await reload();
        return false;
      }
    },
    [user, reload],
  );

  const signOut = useCallback(async () => {
    // 'local': sign out this device only. The default signs the person out everywhere,
    // which would force every other device to ask for a new e-mail.
    await supabase.auth.signOut({ scope: 'local' });
    setDb(null);
  }, []);

  const value = useMemo<Store | null>(() => {
    if (!db || phase !== 'ready') return null;
    const list = (name: string) => ((db.lists ?? []).find((l: Row) => l.id === name)?.values ?? []) as string[];
    const fullDb = async () => (LOCAL ? db : { ...db, changelog: await loadChangelog() });
    return { db, user, setUser, apply, reload, list, cloud: !LOCAL, email, signOut, fullDb };
  }, [db, phase, user, setUser, apply, reload, email, signOut]);

  if (phase === 'signed-out') return <SignIn problem={error} />;
  if (phase === 'not-member') return <NotMember email={email} onSignOut={signOut} />;
  if (!value) return <div className="page">{error ? <p className="error">{error}</p> : <p>Loading…</p>}</div>;
  return (
    <Ctx.Provider value={value}>
      {error && <div className="error banner">{error} <button className="small" onClick={() => setError(null)}>OK</button></div>}
      {children}
    </Ctx.Provider>
  );
}

const remembered = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const remember = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

/**
 * Two ways in. A password, for every day (the browser or phone can save it).
 * A code by e-mail, for the first time on a device or when the password is
 * forgotten; the password is then set from inside the site.
 * Either way the device stays signed in until someone presses Sign out.
 */
function SignIn({ problem }: { problem: string | null }) {
  const [mail, setMail] = useState(() => remembered('last_email'));
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'password' | 'code'>(() => (remembered('has_password') ? 'password' : 'code'));
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'checking'>('idle');
  const [err, setErr] = useState<string | null>(problem ?? (linkError ? `That sign-in link did not work (${linkError}). Ask for a new one.` : null));
  const address = mail.trim().toLowerCase();
  const validMail = () => {
    if (/^\S+@\S+\.\S+$/.test(address)) return true;
    setErr('Type your full e-mail address.');
    return false;
  };
  const withPassword = async () => {
    if (!validMail()) return;
    if (!password) return setErr('Type your password, or get a code by e-mail instead.');
    setState('checking');
    setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: address, password });
    if (error) {
      setErr(`That did not work (${error.message}). If you have not set a password yet, get a code by e-mail.`);
      setState('idle');
    } else {
      remember('last_email', address);
      remember('has_password', '1');
    }
  };
  const send = async () => {
    if (!validMail()) return;
    setState('sending');
    setErr(null);
    const { error } = await supabase.auth.signInWithOtp({ email: address, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) {
      setErr(error.message);
      setState('idle');
    } else {
      remember('last_email', address);
      setCode('');
      setState('sent');
    }
  };
  // The code works wherever it is typed, so it also signs in the home-screen
  // app on a phone, where a link from the mail would open in the browser instead.
  const check = async () => {
    const token = code.replace(/\D/g, '');
    if (token.length < 6) return setErr('Type the whole code from the e-mail.');
    setState('checking');
    setErr(null);
    const { error } = await supabase.auth.verifyOtp({ email: address, token, type: 'email' });
    if (error) {
      setErr(`That code did not work (${error.message}). Check it, or ask for a new one.`);
      setState('sent');
    }
    // on success the sign-in listener takes over and this screen goes away
  };
  const waitingForCode = mode === 'code' && (state === 'sent' || state === 'checking');
  return (
    <div className="page" style={{ maxWidth: 460, marginTop: '12vh' }}>
      <div className="panel">
        <h1>Animal tracking</h1>
        {waitingForCode ? (
          <>
            <p><b>Check your e-mail.</b> A message was sent to {address}.</p>
            <p>Type the code from it here:</p>
            <div className="row">
              <input inputMode="numeric" autoComplete="one-time-code" placeholder="code" value={code} autoFocus style={{ flex: 1, fontSize: 20, letterSpacing: 4, textAlign: 'center' }}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))} onKeyDown={(e) => e.key === 'Enter' && check()} />
              <button className="primary" disabled={state === 'checking' || code.length < 6} onClick={check}>{state === 'checking' ? 'Checking…' : 'Sign in'}</button>
            </div>
            <p className="muted">Or open the link in the message, on this device and in this browser. Both work once and expire after a while. Nothing arrived? Look in spam, then try again.</p>
            <div className="row">
              <button onClick={() => setState('idle')}>Back</button>
              <button onClick={send}>Send again</button>
            </div>
          </>
        ) : mode === 'password' ? (
          <form onSubmit={(e) => { e.preventDefault(); withPassword(); }}>
            <div className="form" style={{ gridTemplateColumns: '1fr' }}>
              <label className="f">E-mail<input type="email" name="email" autoComplete="username" value={mail} onChange={(e) => setMail(e.target.value)} /></label>
              <label className="f">Password<input type="password" name="password" autoComplete="current-password" value={password} autoFocus={!!mail} onChange={(e) => setPassword(e.target.value)} /></label>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" onClick={() => { setMode('code'); setErr(null); }}>First time here, or forgot it? Get a code by e-mail</button>
              <span className="spacer" />
              <button className="primary" type="submit" disabled={state === 'checking'}>{state === 'checking' ? 'Signing in…' : 'Sign in'}</button>
            </div>
          </form>
        ) : (
          <>
            <p>Type your e-mail and you get a code. Once inside you can set a password for next time.</p>
            <div className="row">
              <input type="email" autoComplete="email" placeholder="you@example.com" value={mail} autoFocus style={{ flex: 1 }} onChange={(e) => setMail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
              <button className="primary" disabled={state === 'sending'} onClick={send}>{state === 'sending' ? 'Sending…' : 'Send code'}</button>
            </div>
            <p style={{ marginBottom: 0 }}><button onClick={() => { setMode('password'); setErr(null); }}>I have a password</button></p>
          </>
        )}
        {err && <p className="error">{err}</p>}
        <p className="muted" style={{ marginBottom: 0 }}>This device stays signed in until you press Sign out.</p>
      </div>
    </div>
  );
}

/** Set or change the password of the signed-in person. Typed by them only; the site never shows or stores it. */
export function SetPassword({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'done'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    if (a.length < 8) return setErr('Use at least 8 characters.');
    if (a !== b) return setErr('The two passwords are not the same.');
    setState('saving');
    setErr(null);
    const { error } = await supabase.auth.updateUser({ password: a });
    if (error) {
      setErr(error.message);
      setState('idle');
    } else {
      remember('has_password', '1');
      setState('done');
    }
  };
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 420 }} role="dialog" aria-label="Password">
        <h2>Password</h2>
        {state === 'done' ? (
          <>
            <p><b>Saved.</b> From now on you can sign in with your e-mail and this password. The code by e-mail keeps working too.</p>
            <div className="actions"><button className="primary" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); save(); }}>
            <p className="muted">Choose a password for signing in. Let your browser or phone save it.</p>
            <div className="form" style={{ gridTemplateColumns: '1fr' }}>
              <label className="f">New password<input type="password" name="new-password" autoComplete="new-password" value={a} autoFocus onChange={(e) => setA(e.target.value)} /></label>
              <label className="f">Again<input type="password" name="new-password-again" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></label>
            </div>
            {err && <p className="error">{err}</p>}
            <div className="actions">
              <button type="button" onClick={onClose}>Cancel</button>
              <button className="primary" type="submit" disabled={state === 'saving'}>{state === 'saving' ? 'Saving…' : 'Save password'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function NotMember({ email, onSignOut }: { email: string | null; onSignOut: () => void }) {
  return (
    <div className="page" style={{ maxWidth: 460, marginTop: '12vh' }}>
      <div className="panel">
        <h1>Not on the list</h1>
        <p><b>{email}</b> is signed in, but is not on this lab's members list, so there is nothing to show.</p>
        <p className="muted">Ask the person who runs the site to add this address.</p>
        <button onClick={onSignOut}>Sign out</button>
      </div>
    </div>
  );
}

/** Shown while the shared database is still empty: move this computer's data up, once. */
export function FirstUpload() {
  const { db, reload } = useStore();
  const [local, setLocal] = useState<DB | null>(null);
  const [state, setState] = useState('');
  useEffect(() => {
    readLocal().then(setLocal).catch(() => setLocal(null));
  }, []);
  if (LOCAL || db.animals.length > 0) return null;
  const count = local ? Object.entries(local).filter(([t]) => t !== 'plan_undo' && t !== 'changelog').reduce((n, [, rows]) => n + rows.length, 0) : 0;
  const go = async () => {
    if (!local) return;
    try {
      const n = await uploadAll(local, (done, total) => setState(`Uploading… ${done} of ${total}`));
      setState(`Uploaded ${n} rows.`);
      await reload();
    } catch (e) {
      setState('Upload stopped: ' + String(e));
      await reload();
    }
  };
  return (
    <div className="page">
      <div className="panel">
        <h1>The shared database is empty</h1>
        {local ? (
          <>
            <p>This computer holds {local.animals?.length ?? 0} animals, {local.sessions?.length ?? 0} sessions and {local.surgeries?.length ?? 0} surgeries ({count} rows in all). Upload them once to start working from the shared database.</p>
            <p className="muted">The file on this computer is not changed. The local change log and undo snapshots stay behind.</p>
            <button className="primary" disabled={state.startsWith('Uploading')} onClick={go}>Upload this computer's data</button>
          </>
        ) : (
          <p className="muted">Open the site on the computer that holds the data (npm run dev) to upload it.</p>
        )}
        {state && <p><b>{state}</b></p>}
      </div>
    </div>
  );
}
