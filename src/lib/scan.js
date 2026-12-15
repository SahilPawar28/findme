import { fetchPreview } from './drive.js'
import { facesDeep, bestDistance, KEEP } from './faces.js'

const SCAN_SIZE = 1600 // px, longest side used for face search
const VIEW_SIZE = 1100 // px, copy kept for matches (grid + lightbox)
const AHEAD = 4 // photos downloading in parallel while one is being scanned

// Some formats (iPhone HEIC in Safari) only open through an <img>, not createImageBitmap.
function viaImg(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      res(img) // a detached <img> reports its natural size as width/height
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      rej(new Error("can't open this image type"))
    }
    img.src = url
  })
}

async function decode(blob) {
  // phone photos keep their rotation in EXIF; apply it
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => viaImg(blob))
  const scale = Math.min(1, SCAN_SIZE / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale)
  c.height = Math.round(bmp.height * scale)
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close?.()
  return c
}

function viewCopy(canvas) {
  const scale = Math.min(1, VIEW_SIZE / Math.max(canvas.width, canvas.height))
  const c = document.createElement('canvas')
  c.width = Math.round(canvas.width * scale)
  c.height = Math.round(canvas.height * scale)
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height)
  return new Promise((res) => c.toBlob((b) => res(URL.createObjectURL(b)), 'image/jpeg', 0.85))
}

/**
 * Scan every file for the people's faces.
 * people: [{id, refs}]
 * onMatch({file, people: {[id]: {distance, box, descriptor}}, w, h, url}) for each photo with at least one of them
 *   (box, w and h are in the same pixel space)
 * onProgress({done, total, failed, faces})
 */
export async function runScan({ files, people, deep, signal, onMatch, onProgress }) {
  const pending = new Map()
  const load = (i) =>
    fetchPreview(files[i], SCAN_SIZE, signal)
      .then(decode)
      .catch((error) => ({ error }))
  const stats = { done: 0, total: files.length, failed: 0, faces: 0 }

  for (let i = 0; i < files.length; i++) {
    for (let j = i; j < Math.min(files.length, i + AHEAD); j++) if (!pending.has(j)) pending.set(j, load(j))
    const canvas = await pending.get(i)
    pending.delete(i)
    if (signal.aborted) break

    if (canvas.error) {
      stats.failed++
    } else {
      try {
        const faces = await facesDeep(canvas, deep)
        stats.faces += faces.length
        // each face goes to the one person it looks most like,
        // so one face never counts as two people
        const found = {}
        for (const f of faces) {
          let who = null
          let d = Infinity
          for (const p of people) {
            const pd = bestDistance(f.descriptor, p.refs)
            if (pd < d) {
              d = pd
              who = p.id
            }
          }
          if (who && d <= KEEP && (!found[who] || d < found[who].distance)) found[who] = { distance: d, box: f.box, descriptor: f.descriptor }
        }
        if (Object.keys(found).length && !signal.aborted) {
          const url = await viewCopy(canvas)
          onMatch({ file: files[i], people: found, w: canvas.width, h: canvas.height, url })
        }
      } catch {
        stats.failed++
      }
    }
    stats.done++
    onProgress({ ...stats })
    // let the page breathe between photos
    await new Promise((r) => setTimeout(r, 0))
  }
}
