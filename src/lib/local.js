// Photos from this device: picked files, a picked folder, or a drag-and-drop.
// They become the same {id, name, path} list a Drive folder gives, with the
// File itself in `local`, so the scan and the ZIP read it straight from disk.
// Nothing is uploaded.

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i

export const isImage = (file) => file.type.startsWith('image/') || IMAGE_EXT.test(file.name)

let n = 0
function toItem(file, relPath = '') {
  // relPath is "Folder/sub/photo.jpg": keep the subfolders below the picked folder
  const parts = relPath.split('/').filter(Boolean)
  const path = parts.length > 2 ? `${parts.slice(1, -1).join('/')}/` : ''
  return { id: `local-${Date.now()}-${n++}`, name: file.name, path, local: file, size: file.size }
}

/** From an <input type=file> (files or a folder). */
export function fromFileList(list) {
  const all = Array.from(list || [])
  const items = all.filter(isImage).map((f) => toItem(f, f.webkitRelativePath))
  const root = all[0]?.webkitRelativePath?.split('/')[0] || ''
  return { items, root, skipped: all.length - items.length }
}

/** From a drop, walking into dropped folders. */
export async function fromDrop(dataTransfer) {
  const entries = Array.from(dataTransfer.items || [])
    .map((it) => it.webkitGetAsEntry?.())
    .filter(Boolean)
  if (!entries.length) return fromFileList(dataTransfer.files)

  const items = []
  let skipped = 0
  const root = entries.length === 1 && entries[0].isDirectory ? entries[0].name : ''
  const fileOf = (entry) => new Promise((res, rej) => entry.file(res, rej))
  const readAll = async (dir) => {
    const reader = dir.createReader()
    const out = []
    // readEntries returns at most ~100 at a time
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej))
      if (!batch.length) return out
      out.push(...batch)
    }
  }
  const walk = async (entry, depth) => {
    if (entry.isFile) {
      const file = await fileOf(entry)
      if (isImage(file)) items.push(toItem(file, entry.fullPath))
      else skipped++
    } else if (entry.isDirectory && depth < 8) {
      for (const child of await readAll(entry)) await walk(child, depth + 1)
    }
  }
  for (const e of entries) await walk(e, 0)
  return { items, root, skipped }
}
