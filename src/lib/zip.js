import JSZip from 'jszip'
import { fetchOriginal } from './drive.js'

/** Download the original files into one ZIP. onProgress(done, total). */
export async function zipOriginals(files, { name, signal, onProgress }) {
  const zip = new JSZip()
  const used = new Set()
  const unique = (path) => {
    let p = path
    let n = 1
    while (used.has(p.toLowerCase())) {
      const dot = path.lastIndexOf('.')
      p = dot > 0 ? `${path.slice(0, dot)} (${n})${path.slice(dot)}` : `${path} (${n})`
      n++
    }
    used.add(p.toLowerCase())
    return p
  }

  const { failed, reason } = await fetchOriginals(files, {
    signal,
    onProgress,
    onFile: (f, blob) => zip.file(unique(`${f.path || ''}${f.name}`), blob, { binary: true }),
  })
  if (signal?.aborted) return { failed, reason }

  if (failed === files.length) return { failed, reason }
  // photos are already compressed, so just store them
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' })
  saveBlob(blob, `${name}.zip`)
  return { failed, reason }
}

/** Fetch originals two at a time (more makes Google start refusing). onFile(file, blob) for each one that arrives. */
export async function fetchOriginals(files, { signal, onProgress, onFile }) {
  let done = 0
  let failed = 0
  let reason = ''
  let next = 0
  const worker = async () => {
    while (next < files.length && !signal?.aborted) {
      const f = files[next++]
      try {
        onFile(f, await fetchOriginal(f, signal))
      } catch (e) {
        if (signal?.aborted) return
        failed++
        reason ||= whyFailed(e)
      }
      onProgress?.(++done, files.length)
    }
  }
  await Promise.all([worker(), worker()])
  return { failed, reason }
}

// ---- saving straight to a phone's gallery, through the share sheet ----
const asFile = (blob, name) => (blob instanceof File && blob.type ? blob : new File([blob], name, { type: blob.type || 'image/jpeg' }))

/** Phones and tablets that can share image files (iOS "Save Images", Android "Save to Gallery"/Photos). */
export const canShareToPhotos = (() => {
  try {
    if (typeof navigator === 'undefined' || !navigator.canShare) return false
    if (!window.matchMedia('(pointer: coarse)').matches) return false
    return navigator.canShare({ files: [new File([''], 'a.jpg', { type: 'image/jpeg' })] })
  } catch {
    return false
  }
})()

/** Get the originals ready to share. Sharing itself must happen on a fresh tap, so it's a separate step. */
export async function prepareForPhotos(files, { signal, onProgress }) {
  const out = []
  const { failed, reason } = await fetchOriginals(files, { signal, onProgress, onFile: (f, blob) => out.push(asFile(blob, f.name)) })
  return { files: out, failed, reason }
}

/** Open the share sheet. Returns false if the user closed it. */
export async function shareFiles(files) {
  try {
    await navigator.share({ files })
    return true
  } catch (e) {
    if (e.name === 'AbortError') return false
    throw e
  }
}

/** One photo: share sheet on phones, a normal download elsewhere or if the tap has gone stale. */
export async function saveOne(blob, name) {
  if (canShareToPhotos) {
    try {
      return await shareFiles([asFile(blob, name)])
    } catch {
      /* fall through to a download */
    }
  }
  saveBlob(blob, name)
  return true
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function whyFailed(e) {
  if (e.status === 429) return 'Google is limiting downloads right now'
  if (e.status === 403) return 'Google refused the download'
  if (e.status) return `Google answered ${e.status}`
  return 'Google blocked the request'
}
