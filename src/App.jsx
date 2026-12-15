import { useEffect, useState } from 'react'
import { loadFaceModels, warmUp } from './lib/faces.js'
import { Logo } from './components/Icons.jsx'
import FolderStep from './components/FolderStep.jsx'
import PeopleStep from './components/PeopleStep.jsx'
import FindStep from './components/FindStep.jsx'

const STEPS = ['Photos', 'Faces', 'Find']

export default function App() {
  const [step, setStep] = useState(0)
  const [folder, setFolder] = useState(null) // {id, name, files}
  const [people, setPeople] = useState(null) // [{id, name, color, thumb, refs}]
  const [modelsReady, setModelsReady] = useState(false)
  const [modelError, setModelError] = useState(null)
  const [installPrompt, setInstallPrompt] = useState(null)

  // offer "Install app" where the browser supports it (Chrome, Edge, Android)
  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    const onInstalled = () => setInstallPrompt(null)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  async function install() {
    installPrompt.prompt()
    await installPrompt.userChoice.catch(() => {})
    setInstallPrompt(null)
  }

  useEffect(() => {
    loadFaceModels()
      .then(() => {
        setModelsReady(true)
        return warmUp()
      })
      .catch((e) => setModelError(e.message))
  }, [])

  const canGo = (i) => i === 0 || (i === 1 && folder) || (i === 2 && folder && people)

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setStep(0)} aria-label="FindMyPics home">
          <Logo />
          <span>
            FindMy<span className="brand-hl">Pics</span>
          </span>
        </button>
        {installPrompt && step === 0 && (
          <button className="btn ghost sm install-btn" onClick={install}>
            Install app
          </button>
        )}
        <nav className="stepper" aria-label="Steps">
          {STEPS.map((s, i) => (
            <button
              key={s}
              className={`step ${i === step ? 'is-current' : ''} ${i < step ? 'is-done' : ''}`}
              disabled={!canGo(i)}
              onClick={() => setStep(i)}
            >
              <span className="step-num">{i < step ? '✓' : i + 1}</span>
              <span className="step-label">{s}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="main">
        {modelError && <div className="banner error">Couldn't load the face models: {modelError}</div>}
        {step === 0 && (
          <FolderStep
            initial={folder}
            onDone={(f) => {
              setFolder(f)
              setStep(1)
            }}
          />
        )}
        {step === 1 && (
          <PeopleStep
            modelsReady={modelsReady}
            onBack={() => setStep(0)}
            onDone={(p) => {
              setPeople(p)
              setStep(2)
            }}
          />
        )}
        {step === 2 && <FindStep folder={folder} people={people} onRetakeFace={() => setStep(1)} onNewFolder={() => setStep(0)} />}
      </main>

      <footer className="foot">
        <span className="lock">🔒</span> Runs entirely in your browser. Faces never leave this device.
      </footer>
    </div>
  )
}
