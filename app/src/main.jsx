import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App.jsx'
import './styles.css'
import { logDiag } from './diag.js'

// Capture crashes into the diagnostics log so a WebView reload still shows what
// went wrong right before it (the user asked: does it crash? — now we'll know).
window.addEventListener('error', (e) =>
  logDiag('crash', `${e.message} @ ${e.filename || '?'}:${e.lineno || '?'}`)
)
window.addEventListener('unhandledrejection', (e) =>
  logDiag('crash', `unhandledrejection: ${e.reason?.message || e.reason}`)
)

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
