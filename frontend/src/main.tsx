import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Chart as ChartJS } from 'chart.js'
import './index.css'
import { UI_FONT_FAMILY } from './theme/typography'
import App from './App'
import { LanguageProvider } from './i18n/LanguageProvider'
import { ThemeProvider } from './theme/ThemeProvider'
import { AuthProvider } from './context/AuthContext'

ChartJS.defaults.font.family = UI_FONT_FAMILY
ChartJS.defaults.font.size = 13
ChartJS.defaults.locale = 'en-US'
// Canvas charts created before the local faces finish loading must remeasure text.
if (document.fonts) {
  document.fonts.addEventListener('loadingdone', () => {
    for (const chart of Object.values(ChartJS.instances)) chart.update('none')
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  </StrictMode>,
)