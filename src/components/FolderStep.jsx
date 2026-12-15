import { useEffect, useRef, useState } from 'react'
import { extractFolderId, getFolder, hasApiKey, listImages } from '../lib/drive.js'
import { fromDrop, fromFileList } from '../lib/local.js'
import { ArrowRight, DriveIcon, FolderIcon, Images, Spinner } from './Icons.jsx'

// folder picking works on computers; phones open their photo picker instead
const canPickFolder = typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches

export default function FolderStep({ initial, onDone }) {
  const [link, setLink] = useState(initial?.link || '')
  const [status, setStatus] = useState(null) // {kind:'busy'|'error', text}
  const [dragging, setDragging] = useState(false)
  const abortRef = useRef(null)
  const photosRef = useRef(null)
  const folderRef = useRef(null)

  function takeLocal({ items, root, skipped }) {
    if (!items.length) {
      return setStatus({ kind: 'error', text: skipped ? `No photos in what you picked (${skipped} other file${skipped === 1 ? '' : 's'} skipped).` : 'No photos picked.' })
    }
    setStatus(null)
    onDone({ id: `device-${Date.now()}`, name: root || 'Photos from this device', files: items, source: 'device' })
  }

  // drop photos or a folder anywhere on the page
  useEffect(() => {
    let depth = 0
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files')
    const enter = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e) => hasFiles(e) && e.preventDefault()
    const leave = () => {
      depth = Math.max(0, depth - 1)
      if (!depth) setDragging(false)
    }
    const drop = async (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      setStatus({ kind: 'busy', text: 'Reading your photos…' })
      try {
        takeLocal(await fromDrop(e.dataTransfer))
      } catch (err) {
        setStatus({ kind: 'error', text: `Couldn't read those files: ${err.message}` })
      }
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  })

  async function submit(e) {
    e.preventDefault()
    if (!hasApiKey()) return setStatus({ kind: 'error', text: 'Missing VITE_GOOGLE_API_KEY in .env. Add it and restart the dev server.' })
    const id = extractFolderId(link)
    if (!id) return setStatus({ kind: 'error', text: "That doesn't look like a Google Drive folder link." })
    if (initial?.id === id) return onDone(initial)

    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    try {
      setStatus({ kind: 'busy', text: 'Opening folder…' })
      const meta = await getFolder(id, ac.signal)
      setStatus({ kind: 'busy', text: `Looking for photos in “${meta.name}”…` })
      const files = await listImages(id, {
        signal: ac.signal,
        onProgress: (n, path) => setStatus({ kind: 'busy', text: `Found ${n} photo${n === 1 ? '' : 's'}${path ? ` · ${path}` : ''}` }),
      })
      if (!files.length) return setStatus({ kind: 'error', text: `No photos found in “${meta.name}” or its subfolders.` })
      setStatus(null)
      onDone({ id, name: meta.name, files, link })
    } catch (err) {
      if (ac.signal.aborted) return
      setStatus({ kind: 'error', text: err.friendly ? err.message : `Something went wrong: ${err.message}` })
    }
  }

  const busy = status?.kind === 'busy'

  return (
    <section className="hero fade-in">
      <p className="eyebrow">Event photos · Trips · Weddings</p>
      <h1>
        Find every photo <br />
        <span className="hl">you're in.</span>
      </h1>
      <p className="lede">Paste a shared Google Drive folder or pick photos from your device, take a few quick selfies, and FindMyPics picks out the ones with you in them.</p>

      <form className="link-form" onSubmit={submit}>
        <label className="link-input">
          <DriveIcon />
          <input
            type="text"
            inputMode="url"
            placeholder="https://drive.google.com/drive/folders/…"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={busy}
            autoFocus
            aria-label="Google Drive folder link"
          />
        </label>
        <button className="btn primary lg" disabled={busy || !link.trim()}>
          {busy ? <Spinner /> : <>Continue <ArrowRight /></>}
        </button>
      </form>

      <div className={`form-status ${status?.kind || ''}`} role="status">
        {status?.text || 'The folder must be shared as “Anyone with the link: Viewer”.'}
      </div>

      <div className="or">
        <span>or use photos from this device</span>
      </div>
      <div className="device-row">
        <button className="btn ghost lg" onClick={() => photosRef.current?.click()} disabled={busy}>
          <Images /> Choose photos
        </button>
        {canPickFolder && (
          <button className="btn ghost lg" onClick={() => folderRef.current?.click()} disabled={busy}>
            <FolderIcon /> Choose a folder
          </button>
        )}
      </div>
      <p className="muted small device-hint">
        {canPickFolder
          ? 'Any folder on your computer, including OneDrive, Dropbox or iCloud folders. Or just drop photos anywhere on this page.'
          : 'Pick from your gallery, including iCloud and Google Photos on your phone.'}{' '}
        They stay on your device.
      </p>
      <input
        ref={photosRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          takeLocal(fromFileList(e.target.files))
          e.target.value = ''
        }}
      />
      <input
        ref={folderRef}
        type="file"
        webkitdirectory=""
        multiple
        hidden
        onChange={(e) => {
          takeLocal(fromFileList(e.target.files))
          e.target.value = ''
        }}
      />

      {initial && !busy && (
        <p className="muted small">
          Last time: <strong>{initial.name}</strong> · {initial.files.length} photos{' '}
          <button className="link-btn small" onClick={() => onDone(initial)}>
            Use again
          </button>
        </p>
      )}

      {dragging && (
        <div className="drop-overlay">
          <div className="drop-box">
            <Images />
            <strong>Drop photos or a folder</strong>
            <span className="muted small">They stay on your device</span>
          </div>
        </div>
      )}

      <ol className="how">
        <li>
          <span className="how-n">1</span>
          <div>
            <strong>Pick the photos</strong>
            <p>A shared Drive folder, or photos on your device.</p>
          </div>
        </li>
        <li>
          <span className="how-n">2</span>
          <div>
            <strong>Show your face</strong>
            <p>5–6 selfies from different angles. Couples and groups too.</p>
          </div>
        </li>
        <li>
          <span className="how-n">3</span>
          <div>
            <strong>Get your photos</strong>
            <p>Review the matches, download them as a ZIP.</p>
          </div>
        </li>
      </ol>
    </section>
  )
}
