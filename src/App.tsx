import { NavLink, Route, Routes } from 'react-router-dom';
import Animal from './pages/Animal';
import Animals from './pages/Animals';
import ApplyPending from './pages/Apply';
import Cages from './pages/Cages';
import Export from './pages/Export';
import Results from './pages/Results';
import Surgeries from './pages/Surgeries';
import Viruses from './pages/Viruses';
import Week from './pages/Week';
import Weigh from './pages/Weigh';
import { useState } from 'react';
import { FirstUpload, SetPassword, useStore } from './store';

const DEFAULT_USERS: string[] = [];

export default function App() {
  const { user, setUser, list, apply, db, cloud, email, signOut } = useStore();
  const users = list('Users').length ? list('Users') : DEFAULT_USERS;

  // local mode only: the name is picked by hand. In shared mode it comes from the sign-in.
  const pick = async (v: string) => {
    if (v !== '__new') return setUser(v);
    const name = window.prompt('Name')?.trim();
    if (!name) return;
    const row = { id: 'Users', values: [...new Set([...users, name])] };
    await apply([db.lists.some((l) => l.id === 'Users') ? { op: 'update', table: 'lists', id: 'Users', patch: row } : { op: 'insert', table: 'lists', row }]);
    setUser(name);
  };
  const [pw, setPw] = useState(false);
  const needName = !cloud && !user;
  const empty = cloud && db.animals.length === 0;

  return (
    <>
      <header className="top">
        <span className="brand">Animal tracking{!cloud && <span className="pill" style={{ marginLeft: 8 }} title="Working on the file on this computer, not the shared database">local</span>}</span>
        <nav>
          <NavLink to="/" end>Week</NavLink>
          <NavLink to="/animals">Animals</NavLink>
          <NavLink to="/surgeries">Surgeries</NavLink>
          <NavLink to="/cages">Cages</NavLink>
          <NavLink to="/viruses">Viruses</NavLink>
          <NavLink to="/results">Results</NavLink>
          <NavLink to="/weigh">Quick weigh</NavLink>
          <NavLink to="/export">Export</NavLink>
        </nav>
        {cloud ? (
          <span className="user" title={email ?? ''}>
            <b>{user}</b>
            <button className="small" onClick={() => setPw(true)} title="Set or change your password">Password</button>
            <button className="small" onClick={signOut}>Sign out</button>
          </span>
        ) : (
          <span className={'user' + (user ? '' : ' missing')}>
            <span className="muted">I am</span>
            <select value={user} onChange={(e) => pick(e.target.value)}>
              {!user && <option value="">choose…</option>}
              {[...new Set([...users, user])].filter(Boolean).map((u) => <option key={u}>{u}</option>)}
              <option value="__new">+ add name</option>
            </select>
          </span>
        )}
      </header>
      {pw && <SetPassword onClose={() => setPw(false)} />}
      {empty ? (
        <FirstUpload />
      ) : needName ? (
        <div className="page">
          <div className="panel">
            <h1>Who is using the app?</h1>
            <p>Every change is recorded with a name. Choose yours to continue.</p>
            <div className="row">
              {users.map((u) => <button key={u} className="primary" onClick={() => setUser(u)}>{u}</button>)}
              <button onClick={() => pick('__new')}>+ add name</button>
            </div>
          </div>
        </div>
      ) : (
        <Routes>
          <Route path="/" element={<Week />} />
          <Route path="/animals" element={<Animals />} />
          <Route path="/animals/:id" element={<Animal />} />
          <Route path="/surgeries" element={<Surgeries />} />
          <Route path="/cages" element={<Cages />} />
          <Route path="/viruses" element={<Viruses />} />
          <Route path="/weigh" element={<Weigh />} />
          <Route path="/export" element={<Export />} />
          <Route path="/results" element={<Results />} />
          <Route path="/apply" element={<ApplyPending />} />
        </Routes>
      )}
    </>
  );
}
