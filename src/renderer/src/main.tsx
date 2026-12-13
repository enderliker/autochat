import { createRoot } from 'react-dom/client'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/public-sans'
import './styles.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<App />)
