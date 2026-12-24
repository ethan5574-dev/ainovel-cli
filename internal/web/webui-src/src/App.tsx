import { useEffect, useState } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { getSetupStatus } from './api/client'
import { I18nProvider } from './i18n/I18nContext'
import { Dashboard } from './routes/Dashboard'
import { Library } from './routes/Library'
import { Onboarding } from './routes/Onboarding'
import { SSEProvider } from './state/SSEProvider'

type SetupState = 'checking' | 'needed' | 'ready'

// Data router enables useBlocker so unsaved chapter edits also guard browser Back/Forward.
const router = createBrowserRouter([
  { path: '/library', element: <Library /> },
  { path: '*', element: <Dashboard /> },
])

// Root gate: decide onboarding vs. dashboard from GET /api/setup/status before mounting the
// SSEProvider (connecting /api/events against an unattached runtime would just 503-loop).
function App() {
  const [setup, setSetup] = useState<SetupState>('checking')

  useEffect(() => {
    let cancelled = false
    getSetupStatus()
      .then((res) => !cancelled && setSetup(res.needsSetup ? 'needed' : 'ready'))
      .catch(() => !cancelled && setSetup('ready')) // fail open: older backends without this endpoint
    return () => {
      cancelled = true
    }
  }, [])

  if (setup === 'checking') return null
  if (setup === 'needed') {
    return (
      <I18nProvider>
        <Onboarding onComplete={() => setSetup('ready')} />
      </I18nProvider>
    )
  }

  return (
    <I18nProvider>
      <SSEProvider>
        <RouterProvider router={router} />
      </SSEProvider>
    </I18nProvider>
  )
}

export default App
