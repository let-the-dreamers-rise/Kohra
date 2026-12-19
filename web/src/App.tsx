import { HashRouter, NavLink, Route, Routes } from 'react-router-dom';
import Home from './pages/Home';
import Measure from './pages/Measure';
import Radar from './pages/Radar';
import Walk from './pages/Walk';
import Science from './pages/Science';
import Watch from './pages/Watch';

export default function App() {
  return (
    <HashRouter>
      <header className="nav">
        <NavLink to="/" className="brand"><span className="logo" />KOHRA</NavLink>
        <nav>
          <NavLink to="/measure">Measure</NavLink>
          <NavLink to="/radar">Fog radar</NavLink>
          <NavLink to="/watch">Fog Ahead</NavLink>
          <NavLink to="/walk">Walk</NavLink>
          <NavLink to="/science">Science</NavLink>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/measure" element={<Measure />} />
          <Route path="/radar" element={<Radar />} />
          <Route path="/watch" element={<Watch />} />
          <Route path="/watch/:id" element={<Watch />} />
          <Route path="/walk" element={<Walk />} />
          <Route path="/science" element={<Science />} />
        </Routes>
      </main>
    </HashRouter>
  );
}
