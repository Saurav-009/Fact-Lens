import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { VerifyProvider } from './context/VerifyContext'
import Dashboard from './pages/Dashboard'
import LiveRadar  from './pages/LiveRadar'
import Settings   from './pages/Settings'
import Verdict    from './pages/Verdict'
import History    from './pages/History'
import Analytics  from './pages/Analytics'

function App() {
  return (
    <VerifyProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/"           element={<Dashboard />} />
          <Route path="/live-radar" element={<LiveRadar />} />
          <Route path="/settings"   element={<Settings />} />
          <Route path="/verdict"    element={<Verdict />} />
          <Route path="/history"    element={<History />} />
          <Route path="/analytics"  element={<Analytics />} />
        </Routes>
      </BrowserRouter>
    </VerifyProvider>
  )
}

export default App
