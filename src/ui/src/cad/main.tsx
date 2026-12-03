// src/ui/src/cad/main.tsx
// Mount entry for Clinic Admin Dashboard (CAD)

import { render } from 'preact'
import { CadApp } from './CadApp'
import { EnvErrorScreen } from '../app/components/EnvErrorScreen'
import { validateEnvironment } from '../env'
import '../styles/cad.css'

const container = document.getElementById('root')
if (container) {
  const envError = validateEnvironment()
  if (envError) {
    render(<EnvErrorScreen message={envError} surfaceName="NutriScore CAD" />, container)
  } else {
    render(<CadApp />, container)
  }
}
