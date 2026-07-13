import './styles.css'
import ParticipantPage from './pages/ParticipantPage'
import AdminPage from './pages/AdminPage'

function App() {
  return window.location.hash === '#/admin' ? <AdminPage /> : <ParticipantPage />
}

export default App
