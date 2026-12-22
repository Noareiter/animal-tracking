import { NavLink, Route, Routes } from 'react-router-dom';
import Animal from './pages/Animal';
import Animals from './pages/Animals';
import Cages from './pages/Cages';
import Export from './pages/Export';
import Surgeries from './pages/Surgeries';
import Viruses from './pages/Viruses';
import Week from './pages/Week';
import Weigh from './pages/Weigh';
import { useStore } from './store';

const DEFAULT_USERS: string[] = [];

export default function App() {
  const { user, setUser, list, apply, db } = useStore();
  const users = list('Users').length ? list('Users') : DEFAULT_USERS;

  const pick = async (v: string) => {
    if (v !== '__new') return setUser(v);
    const name = window.prompt('Name')?.trim();
    if (!name) return;
    const row = { id: 'Users', values: [...new Set([...users, name])] };
    await apply([db.lists.some((l) => l.id === 'Users') ? { op: 'update', table: 'lists', id: 'Users', patch: row } : { op: 'insert', table: 'lists', row }]);
    setUser(name);
  };

  return (
    <>
      <header className="top">
        <span className="brand">Animal tracking</span>
        <nav>
          <NavLink to="/" end>Week</NavLink>
          <NavLink to="/animals">Animals</NavLink>
          <NavLink to="/surgeries">Surgeries</NavLink>
          <NavLink to="/cages">Cages</NavLink>
          <NavLink to="/viruses">Viruses</NavLink>
          <NavLink to="/weigh">Quick weigh</NavLink>
          <NavLink to="/export">Export</NavLink>
        </nav>
        <span className={'user' + (user ? '' : ' missing')}>
          <span className="muted">I am</span>
          <select value={user} onChange={(e) => pick(e.target.value)}>
            {!user && <option value="">choose…</option>}
            {users.map((u) => <option key={u}>{u}</option>)}
            <option value="__new">+ add name</option>
          </select>
        </span>
      </header>
      {!user ? (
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
      </Routes>
      )}
    </>
  );
}
