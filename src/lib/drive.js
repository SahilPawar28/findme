// Google Drive, read-only, straight from the browser with an API key.
// Works for folders shared as "Anyone with the link: Viewer".
const API = 'https://www.googleapis.com/drive/v3/files'
const KEY = import.meta.env.VITE_GOOGLE_API_KEY

export const hasApiKey = () => Boolean(KEY)

export function extractFolderId(link) {
  const s = (link || '').trim()
  const patterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/,
    /drive\.google\.com\/open\?id=([\w-]+)/,
    /[?&]id=([\w-]{20,})/,
    /^([\w-]{25,})$/,
  ]
  for (const p of patterns) {
    const m = s.match(p)
    if (m) return m[1]
  }
  return null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url, { signal, as = 'json', tries = 4 } = {}) {
  for (let i = 0; ; i++) {
    let res
    try {
      res = await fetch(url, { signal })
    } catch (e) {
      if (signal?.aborted || i >= tries - 1) throw e
      await sleep(600 * 2 ** i)
      continue
    }
    if (res.ok) return as === 'blob' ? res.blob() : res.json()
    const retry = res.status === 429 || res.status >= 500 || (res.status === 403 && i < tries - 1 && (await isRateLimit(res.clone())))
    if (retry && i < tries - 1) {
      // "too many requests": back off properly, or Google keeps the block on longer
      const after = Number(res.headers.get('retry-after')) * 1000
      await sleep(after || (res.status === 429 ? 3000 : 800) * 2 ** i)
      continue
    }
    let msg = `Drive error ${res.status}`
    try {
      msg = (await res.json()).error?.message || msg
    } catch {
      /* not json */
    }
    const err = new Error(msg)
    err.status = res.status
    throw err
  }
}

async function isRateLimit(res) {
  try {
    const reason = (await res.json()).error?.errors?.[0]?.reason || ''
    return /rate|quota/i.test(reason)
  } catch {
    return false
  }
}

const q = (params) => new URLSearchParams({ ...params, key: KEY, supportsAllDrives: 'true' })

/** Folder name, and a check that it is really a shared folder. */
export async function getFolder(folderId, signal) {
  try {
    const f = await get(`${API}/${folderId}?${q({ fields: 'id,name,mimeType' })}`, { signal })
    if (f.mimeType !== 'application/vnd.google-apps.folder') throw friendly('That link is a single file, not a folder. Paste the folder link.')
    return f
  } catch (e) {
    if (e.status === 404) throw friendly("Can't open that folder. In Drive, set sharing to “Anyone with the link: Viewer” and try again.")
    if (e.status === 403 || e.status === 400) throw friendly(`Google refused the request: ${e.message}`)
    throw e
  }
}

function friendly(msg) {
  const e = new Error(msg)
  e.friendly = true
  return e
}

/** Every image in a folder and its subfolders. onProgress(count, folderName). */
export async function listImages(folderId, { signal, onProgress } = {}) {
  const images = []
  const queue = [{ id: folderId, path: '' }]
  const seen = new Set()
  while (queue.length) {
    const { id, path } = queue.shift()
    if (seen.has(id)) continue
    seen.add(id)
    let pageToken
    do {
      const data = await get(
        `${API}?${q({
          q: `'${id}' in parents and trashed=false`,
          fields: 'nextPageToken,files(id,name,mimeType,thumbnailLink,size,imageMediaMetadata(width,height))',
          pageSize: '1000',
          includeItemsFromAllDrives: 'true',
          ...(pageToken ? { pageToken } : {}),
        })}`,
        { signal },
      )
      for (const f of data.files || []) {
        if (f.mimeType === 'application/vnd.google-apps.folder') queue.push({ id: f.id, path: `${path}${f.name}/` })
        else if (f.mimeType?.startsWith('image/')) images.push({ ...f, path })
      }
      onProgress?.(images.length, path)
      pageToken = data.nextPageToken
    } while (pageToken)
  }
  return images
}

/**
 * A resized copy of the photo (longest side `size` px), already rotated
 * and converted to JPEG/PNG by Google, so HEIC works too. Falls back to
 * the original file.
 */
export async function fetchPreview(file, size, signal) {
  if (file.local) return file.local // a photo from this device
  if (file.thumbnailLink) {
    try {
      return await get(file.thumbnailLink.replace(/=s\d+$/, `=s${size}`), { signal, as: 'blob', tries: 2 })
    } catch (e) {
      if (signal?.aborted) throw e
    }
  }
  return fetchOriginal(file, signal)
}

/**
 * The original file.
 * Google's image server returns the untouched original when asked for `=d`
 * (same bytes, full size, EXIF kept). It is the server the scan already uses,
 * and it doesn't hit the "unusual traffic" block that the Drive API's
 * alt=media download often triggers on photo folders.
 * Its links expire after a few hours, so an expired one is fetched again.
 * The Drive API download is the last resort.
 */
export async function fetchOriginal(file, signal) {
  if (file.local) return file.local // a photo from this device
  const viaImageServer = (link) => get(link.replace(/=s\d+$/, '=d'), { signal, as: 'blob', tries: 3 })
  if (file.thumbnailLink) {
    try {
      return await viaImageServer(file.thumbnailLink)
    } catch (e) {
      if (signal?.aborted) throw e
    }
    try {
      const fresh = await get(`${API}/${file.id}?${q({ fields: 'thumbnailLink' })}`, { signal })
      if (fresh.thumbnailLink) {
        file.thumbnailLink = fresh.thumbnailLink
        return await viaImageServer(fresh.thumbnailLink)
      }
    } catch (e) {
      if (signal?.aborted) throw e
    }
  }
  return get(`${API}/${file.id}?${q({ alt: 'media' })}`, { signal, as: 'blob', tries: 1 })
}

export const driveViewUrl = (id) => `https://drive.google.com/file/d/${id}/view`
