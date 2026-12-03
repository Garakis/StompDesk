import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import App from './App'
import './styles.css'

// Vercel Web Analytics: page views only, no cookies, nothing from the unit. Off on localhost (the
// script only reports from the deployed site).
createRoot(document.getElementById('root')!).render(<StrictMode><App /><Analytics /></StrictMode>)
