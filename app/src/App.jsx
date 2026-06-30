import { Routes, Route, NavLink } from 'react-router-dom'
import Home from './pages/Home.jsx'
import EventPage from './pages/EventPage.jsx'
import Players from './pages/Players.jsx'
import PlayerProfile from './pages/PlayerProfile.jsx'
import StatsPage from './pages/StatsPage.jsx'
import NewGame from './pages/NewGame.jsx'
import Play from './pages/Play.jsx'
import ManualEntry from './pages/ManualEntry.jsx'
import Settings from './pages/Settings.jsx'

export default function App() {
  return (
    <div className="app">
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/event/:dateKey" element={<EventPage />} />
        <Route path="/players" element={<Players />} />
        <Route path="/players/:id" element={<PlayerProfile />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="/new-game" element={<NewGame />} />
        <Route path="/play" element={<Play />} />
        <Route path="/manual" element={<ManualEntry />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
      <nav className="bottom-nav">
        <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
          <span className="nav-ico">🏠</span>
          Home
        </NavLink>
        <NavLink to="/players" className={({ isActive }) => (isActive ? 'active' : '')}>
          <span className="nav-ico">🏊</span>
          Players
        </NavLink>
        <NavLink to="/new-game" className="nav-add">
          <span className="nav-ico">＋</span>
          New game
        </NavLink>
        <NavLink to="/stats" className={({ isActive }) => (isActive ? 'active' : '')}>
          <span className="nav-ico">📊</span>
          Stats
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
          <span className="nav-ico">⚙️</span>
          More
        </NavLink>
      </nav>
    </div>
  )
}
