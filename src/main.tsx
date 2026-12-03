import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import App from './App'
import './styles.css'

// Vercel Web Analytics and Speed Insights: page views and load timings only, no cookies, nothing
// from the unit. Off on localhost (the scripts only report from the deployed site).
createRoot(document.getElementById('root')!).render(<StrictMode><App /><Analytics /><SpeedInsights /></StrictMode>)
