import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { runScan } from '../lib/scan.js'
import { MAYBE, SURE } from '../lib/faces.js'
import { driveViewUrl, fetchOriginal } from '../lib/drive.js'
import { saveLearned } from './PeopleStep.jsx'
import { canShareToPhotos, prepareForPhotos, saveOne, shareFiles, whyFailed, zipOriginals } from '../lib/zip.js'
import { ArrowLeft, ArrowRight, Camera, Check, Close, Download, ExternalLink, Images, Refresh, Spinner, Stop } from './Icons.jsx'

const LEVELS = [
  { label: 'Strict', value: SURE, tip: 'Only clear matches' },
  { label: 'Balanced', value: MAYBE, tip: 'Recommended' },
  { label: 'Loose', value: 0.55, tip: 'More photos, more mistakes. Review them' },
]

function eta(done, total, startedAt) {
  if (done < 3) return ''
  const per = (performance.now() - startedAt) / done
  const s = Math.round((per * (total - done)) / 1000)
  if (s < 60) return `about ${Math.max(5, Math.round(s / 5) * 5)}s left`
  return `about ${Math.round(s / 60)} min left`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const joinNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} & ${names.at(-1)}`)

function Avatar({ person, maybe, size = '' }) {
  return (
    <img
      src={person.thumb}
      alt={person.name}
      title={`${person.name}${maybe ? ' (maybe)' : ''}`}
      className={`avatar ${size} ${person.mirror ? 'mirror' : ''} ${maybe ? 'maybe' : ''}`}
      style={{ '--pc': person.color }}
    />
  )
}

export default function FindStep({ folder, people, onRetakeFace, onNewFolder }) {
  const solo = people.length === 1
  const byId = useMemo(() => Object.fromEntries(people.map((p) => [p.id, p])), [people])

  const [matches, setMatches] = useState([])
  const [progress, setProgress] = useState({ done: 0, total: folder.files.length, failed: 0, faces: 0 })
  const [phase, setPhase] = useState('scanning') // scanning | done | stopped
  const [deep, setDeep] = useState(true)
  const [run, setRun] = useState(0)
  const [level, setLevel] = useState(MAYBE)
  const [removed, setRemoved] = useState(() => new Set())
  const [sel, setSel] = useState(() => new Set()) // empty = everyone
  const [exact, setExact] = useState(true) // only the selected people, nobody else from the group
  const [open, setOpen] = useState(-1)
  const [zip, setZip] = useState(null) // {done,total} | {error}
  const [phone, setPhone] = useState(null) // {done,total} while fetching | {files} ready to save
  const phoneAbort = useRef(null)
  const swipe = useRef(null)
  // faces confirmed with "Yes, that's me": used as extra references on the next scan
  const learnedRef = useRef({})
  const [learned, setLearned] = useState({ count: 0, saved: true, since: 0 })
  const abortRef = useRef(null)
  const zipAbort = useRef(null)
  const startedAt = useRef(0)

  // ---- scanning ----
  useEffect(() => {
    const ac = new AbortController()
    abortRef.current = ac
    const urls = []
    setMatches([])
    setRemoved(new Set())
    setPhase('scanning')
    setLearned((l) => ({ ...l, since: 0 }))
    setProgress({ done: 0, total: folder.files.length, failed: 0, faces: 0 })
    startedAt.current = performance.now()
    runScan({
      files: folder.files,
      people: people.map((p) => ({ ...p, refs: [...p.refs, ...(learnedRef.current[p.id] || [])] })),
      deep,
      signal: ac.signal,
      onMatch: (m) => {
        urls.push(m.url)
        setMatches((list) => [...list, m])
      },
      onProgress: setProgress,
    }).then(() => !ac.signal.aborted && setPhase('done'))
    return () => {
      ac.abort()
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [folder, people, deep, run])

  function stop() {
    abortRef.current?.abort()
    setPhase('stopped')
  }

  // who is in each photo at the chosen strictness
  const found = useMemo(
    () =>
      matches
        .filter((m) => !removed.has(m.file.id))
        .map((m) => ({ ...m, who: people.filter((p) => m.people[p.id]?.distance <= level).map((p) => p.id) }))
        .filter((m) => m.who.length),
    [matches, removed, people, level],
  )
  const fits = useCallback(
    (m, set) => (exact ? m.who.length === set.size && m.who.every((id) => set.has(id)) : [...set].every((id) => m.who.includes(id))),
    [exact],
  )
  const visible = useMemo(() => (sel.size ? found.filter((m) => fits(m, sel)) : found), [found, sel, fits])
  const countFor = (id) => found.filter((m) => fits(m, new Set([id]))).length
  const sureCount = visible.filter((m) => m.who.every((id) => m.people[id].distance <= SURE)).length
  const selNames = people.filter((p) => sel.has(p.id)).map((p) => p.name)

  const scanning = phase === 'scanning'
  const pct = progress.total ? (progress.done / progress.total) * 100 : 0

  const hide = useCallback((id) => setRemoved((s) => new Set(s).add(id)), [])

  // "Yes, that's me": make it a sure match and learn this look (beard, glasses, angle) for later scans
  function confirm(m, personId) {
    const face = m.people[personId]
    if (!face || face.confirmed) return
    setMatches((list) =>
      list.map((x) =>
        x.file.id === m.file.id ? { ...x, people: { ...x.people, [personId]: { ...face, distance: 0, confirmed: true } } } : x,
      ),
    )
    if (face.descriptor) {
      ;(learnedRef.current[personId] ||= []).push(face.descriptor)
      const saved = saveLearned(personId, face.descriptor)
      setLearned((l) => ({ count: l.count + 1, saved: l.saved && saved, since: l.since + 1 }))
    }
  }
  const toggle = (id) =>
    setSel((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  // ---- headline ----
  let title
  if (solo) {
    const n = visible.length
    title = scanning
      ? n
        ? `Found you in ${plural(n, 'photo')} so far…`
        : 'Searching for you…'
      : n
        ? `Found you in ${plural(n, 'photo')}`
        : phase === 'stopped'
          ? 'Search stopped'
          : 'No photos of you found'
  } else {
    const n = found.length
    title = scanning
      ? n
        ? `Found ${plural(n, 'photo')} so far…`
        : `Searching for ${joinNames(people.map((p) => p.name))}…`
      : n
        ? `Found ${plural(n, 'photo')} of your group`
        : phase === 'stopped'
          ? 'Search stopped'
          : 'No photos of your group found'
  }

  const filterLabel = !sel.size
    ? 'everyone'
    : exact
      ? sel.size === 1
        ? `only ${selNames[0]}`
        : `only ${joinNames(selNames)} together`
      : sel.size === 1
        ? `${selNames[0]}, with or without others`
        : `${joinNames(selNames)} together, others allowed`

  // ---- downloads ----
  async function downloadZip() {
    const ac = new AbortController()
    zipAbort.current = ac
    setZip({ done: 0, total: visible.length })
    const suffix = solo ? '' : ` - ${sel.size ? joinNames(selNames) : 'Everyone'}`
    try {
      const { failed, reason } = await zipOriginals(
        visible.map((m) => m.file),
        { name: `FindMyPics - ${folder.name}${suffix}`, signal: ac.signal, onProgress: (done, total) => setZip({ done, total }) },
      )
      if (ac.signal.aborted) return setZip(null)
      const why = reason ? ` (${reason}). Wait a few minutes and try again.` : '.'
      setZip(
        !failed
          ? null
          : failed === visible.length
            ? { error: `Couldn't download the photos${why}` }
            : { error: `${failed} photo${failed > 1 ? 's' : ''} couldn't be downloaded and were left out of the ZIP${why}` },
      )
    } catch (e) {
      setZip(ac.signal.aborted ? null : { error: `Download failed: ${e.message}` })
    }
  }

  // phones: fetch the originals, then a second tap opens the share sheet ("Save Images" / "Save to Photos")
  async function prepareForPhone() {
    const ac = new AbortController()
    phoneAbort.current = ac
    setZip(null)
    setPhone({ done: 0, total: visible.length })
    try {
      const { files, failed, reason } = await prepareForPhotos(
        visible.map((m) => m.file),
        { signal: ac.signal, onProgress: (done, total) => setPhone({ done, total }) },
      )
      if (ac.signal.aborted) return setPhone(null)
      if (!files.length) {
        setPhone(null)
        return setZip({ error: `Couldn't get the photos${reason ? ` (${reason})` : ''}. Wait a few minutes and try again.` })
      }
      setPhone({ files })
      if (failed) setZip({ error: `${failed} photo${failed > 1 ? 's' : ''} couldn't be downloaded and will be left out (${reason}).` })
    } catch (e) {
      setPhone(null)
      if (!ac.signal.aborted) setZip({ error: `Couldn't get the photos: ${e.message}` })
    }
  }
  async function saveToPhone() {
    try {
      if (await shareFiles(phone.files)) setPhone(null)
    } catch (e) {
      setPhone(null)
      setZip({ error: `Your phone couldn't share that many at once (${e.message}). Try a smaller selection, or use the ZIP.` })
    }
  }
  useEffect(() => {
    phoneAbort.current?.abort()
    setPhone(null)
  }, [visible.length])

  async function downloadOne(file) {
    try {
      await saveOne(await fetchOriginal(file), file.name)
    } catch (e) {
      setZip({ error: `Couldn't download ${file.name} (${whyFailed(e)}). Try again in a few minutes.` })
    }
  }

  // ---- lightbox keys ----
  useEffect(() => {
    if (open < 0) return
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(-1)
      if (e.key === 'ArrowRight') setOpen((i) => Math.min(visible.length - 1, i + 1))
      if (e.key === 'ArrowLeft') setOpen((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, visible.length])
  useEffect(() => {
    if (open >= visible.length) setOpen(visible.length - 1)
  }, [open, visible.length])

  const current = open >= 0 ? visible[open] : null
  const pctBox = (m, b) => ({
    left: `${(b.x / m.w) * 100}%`,
    top: `${(b.y / m.h) * 100}%`,
    width: `${(b.width / m.w) * 100}%`,
    height: `${(b.height / m.h) * 100}%`,
  })

  return (
    <section className="find fade-in">
      <div className="scan-card">
        <div className="scan-head">
          <div>
            <p className="eyebrow">{folder.name}</p>
            <h2>{title}</h2>
          </div>
          <div className="row gap">
            {scanning ? (
              <button className="btn ghost sm" onClick={stop}>
                <Stop /> Stop
              </button>
            ) : (
              <button className="btn ghost sm" onClick={() => setRun((n) => n + 1)}>
                <Refresh /> Scan again
              </button>
            )}
          </div>
        </div>

        <div className={`bar ${scanning ? 'is-live' : ''}`}>
          <div className="bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="scan-meta">
          <span>
            {progress.done} / {progress.total} photos checked
            {scanning && eta(progress.done, progress.total, startedAt.current) && ` · ${eta(progress.done, progress.total, startedAt.current)}`}
          </span>
          {progress.failed > 0 && <span className="warn">{progress.failed} couldn't be read</span>}
          <label className="toggle sm" title="Also searches each quarter of the photo up close, to catch small faces in group shots. Slower.">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
            <span>Deep scan for group photos</span>
          </label>
        </div>
      </div>

      {!solo && matches.length > 0 && (
        <div className="who-bar">
          <div className="who-chips" role="group" aria-label="Filter by person">
            <button className={`who-chip all ${!sel.size ? 'on' : ''}`} onClick={() => setSel(new Set())}>
              All <span className="count">{found.length}</span>
            </button>
            {people.map((p) => (
              <button key={p.id} className={`who-chip ${sel.has(p.id) ? 'on' : ''}`} style={{ '--pc': p.color }} onClick={() => toggle(p.id)}>
                <Avatar person={p} />
                {p.name}
                {!sel.size && <span className="count">{countFor(p.id)}</span>}
              </button>
            ))}
          </div>
          <div className="who-foot">
            <span className="muted small">
              Showing <strong className="fg">{filterLabel}</strong> · {plural(visible.length, 'photo')}
              {!sel.size && ' · tap names to filter, tap two or more for photos together'}
            </span>
            {sel.size > 0 && (
              <label className="toggle sm">
                <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
                <span>Only them, nobody else from the group</span>
              </label>
            )}
          </div>
        </div>
      )}

      {matches.length > 0 && (
        <div className="toolbar">
          <div className="seg" role="radiogroup" aria-label="How strict">
            {LEVELS.map((l) => (
              <button key={l.label} role="radio" aria-checked={level === l.value} className={level === l.value ? 'on' : ''} title={l.tip} onClick={() => setLevel(l.value)}>
                {l.label}
              </button>
            ))}
          </div>
          <span className="muted small hide-sm">
            {sureCount} sure · {visible.length - sureCount} maybe{removed.size ? ` · ${removed.size} hidden` : ''}
          </span>
          {removed.size > 0 && (
            <button className="link-btn small" onClick={() => setRemoved(new Set())}>
              Undo hides
            </button>
          )}
          <div className="grow" />
          {canShareToPhotos &&
            (phone?.files ? (
              <button className="btn primary pulse" onClick={saveToPhone}>
                <Images /> Tap to save {phone.files.length} to Photos
              </button>
            ) : phone ? (
              <button className="btn primary" onClick={() => phoneAbort.current?.abort()}>
                <Spinner /> Getting {phone.done}/{phone.total} · Cancel
              </button>
            ) : (
              <button className="btn primary" disabled={!visible.length || !!zip} onClick={prepareForPhone}>
                <Images /> Save {visible.length} to Photos
              </button>
            ))}
          {zip && !zip.error ? (
            <button className={`btn ${canShareToPhotos ? 'ghost' : 'primary'}`} onClick={() => zipAbort.current?.abort()}>
              <Spinner /> Zipping {zip.done}/{zip.total} · Cancel
            </button>
          ) : (
            <button className={`btn ${canShareToPhotos ? 'ghost' : 'primary'}`} disabled={!visible.length || !!phone} onClick={downloadZip}>
              <Download /> {canShareToPhotos ? 'ZIP' : `Download ${visible.length} as ZIP`}
            </button>
          )}
        </div>
      )}
      {zip?.error && <div className="banner error">{zip.error}</div>}
      {learned.since > 0 && !scanning && (
        <div className="banner learn">
          <span>
            <Check /> Learned from {plural(learned.since, 'photo')} you confirmed.
            {learned.saved ? ' Saved with your face for next time.' : ''} Scan again to find more photos like {learned.since > 1 ? 'them' : 'it'}.
          </span>
          <button className="btn primary sm" onClick={() => setRun((n) => n + 1)}>
            <Refresh /> Scan again
          </button>
        </div>
      )}

      {visible.length > 0 ? (
        <div className="grid">
          {visible.map((m, i) => {
            const focus = m.people[m.who[0]].box
            const allSure = m.who.every((id) => m.people[id].distance <= SURE)
            const cx = m.who.reduce((s, id) => s + m.people[id].box.x + m.people[id].box.width / 2, 0) / m.who.length
            const cy = m.who.reduce((s, id) => s + m.people[id].box.y + m.people[id].box.height / 2, 0) / m.who.length
            return (
              <figure key={m.file.id} className="card pop-in" onClick={() => setOpen(i)}>
                <img
                  src={m.url}
                  alt={m.file.name}
                  loading="lazy"
                  style={{ objectPosition: `${((solo ? focus.x + focus.width / 2 : cx) / m.w) * 100}% ${((solo ? focus.y + focus.height / 2 : cy) / m.h) * 100}%` }}
                />
                {solo ? (
                  <span className={`badge ${allSure ? 'sure' : 'maybe'}`}>{allSure ? '✓ You' : 'Maybe'}</span>
                ) : null}
                {solo && !allSure && (
                  <button
                    className="card-yes"
                    title="Yes, that's me"
                    onClick={(e) => {
                      e.stopPropagation()
                      confirm(m, m.who[0])
                    }}
                  >
                    <Check /> Me
                  </button>
                )}
                {!solo && (
                  <span className="avatar-stack">
                    {m.who.map((id) => (
                      <Avatar key={id} person={byId[id]} maybe={m.people[id].distance > SURE} />
                    ))}
                  </span>
                )}
                <button
                  className="card-x"
                  title={solo ? 'Not me' : 'Hide this photo'}
                  onClick={(e) => {
                    e.stopPropagation()
                    hide(m.file.id)
                  }}
                >
                  <Close />
                </button>
                <figcaption>{m.file.name}</figcaption>
              </figure>
            )
          })}
          {scanning && <div className="card ghost-card shimmer" />}
        </div>
      ) : scanning ? (
        <div className="empty">
          <div className="radar">
            <span />
            <span />
            <span />
          </div>
          <p className="muted">Matches show up here as they're found.</p>
        </div>
      ) : sel.size > 0 && found.length > 0 ? (
        <div className="empty">
          <h3>No photos of {filterLabel}</h3>
          <p className="muted">Try another combination{exact ? ', or allow others from the group in the photo' : ''}.</p>
          <div className="row gap center" style={{ marginTop: 20 }}>
            {exact && (
              <button className="btn ghost" onClick={() => setExact(false)}>
                Allow others too
              </button>
            )}
            <button className="btn ghost" onClick={() => setSel(new Set())}>
              Show everyone
            </button>
          </div>
        </div>
      ) : (
        <div className="empty">
          <h3>{matches.length ? 'Nothing at this strictness' : 'No luck this time'}</h3>
          <ul className="tips">
            {level < 0.55 && matches.length > 0 && <li>Try “Loose” above. There are a few weaker matches.</li>}
            {!deep && <li>Turn on deep scan. It finds small faces in group photos.</li>}
            <li>Retake the faces in good light, without glasses or a hat if the photos don't have them.</li>
            <li>Check this is the right folder.</li>
          </ul>
          <div className="row gap center">
            <button className="btn ghost" onClick={onRetakeFace}>
              <Camera /> Retake faces
            </button>
            <button className="btn ghost" onClick={onNewFolder}>
              Another folder
            </button>
          </div>
        </div>
      )}

      {current && (
        <div className="lightbox" onClick={() => setOpen(-1)}>
          <button className="lb-close" onClick={() => setOpen(-1)} aria-label="Close">
            <Close />
          </button>
          {open > 0 && (
            <button
              className="lb-nav prev"
              onClick={(e) => {
                e.stopPropagation()
                setOpen(open - 1)
              }}
              aria-label="Previous"
            >
              <ArrowLeft />
            </button>
          )}
          {open < visible.length - 1 && (
            <button
              className="lb-nav next"
              onClick={(e) => {
                e.stopPropagation()
                setOpen(open + 1)
              }}
              aria-label="Next"
            >
              <ArrowRight />
            </button>
          )}
          <div
            className="lb-body"
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => (swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
            onTouchEnd={(e) => {
              const s = swipe.current
              swipe.current = null
              if (!s) return
              const dx = e.changedTouches[0].clientX - s.x
              const dy = e.changedTouches[0].clientY - s.y
              if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
              setOpen((i) => (dx < 0 ? Math.min(visible.length - 1, i + 1) : Math.max(0, i - 1)))
            }}
          >
            <div className="lb-img">
              <img src={current.url} alt={current.file.name} />
              {current.who.map((id) => (
                <span key={id} className={`lb-face ${solo ? '' : 'named'}`} style={{ ...pctBox(current, current.people[id].box), '--pc': solo ? 'var(--green)' : byId[id].color }}>
                  {!solo && <span className="lb-tag">{byId[id].name}</span>}
                </span>
              ))}
            </div>
            <div className="lb-bar">
              <div className="lb-info">
                <strong>{current.file.name}</strong>
                <span className="muted small">
                  {current.file.path && `${current.file.path.replace(/\/$/, '')} · `}
                  {solo
                    ? current.people[current.who[0]].confirmed
                      ? 'Confirmed by you'
                      : current.people[current.who[0]].distance <= SURE
                        ? 'Strong match'
                        : 'Possible match. Is it you?'
                    : current.who.map((id) => `${byId[id].name}${current.people[id].distance <= SURE ? '' : ' (maybe)'}`).join(', ')}{' '}
                  · {open + 1} of {visible.length}
                </span>
              </div>
              <div className="row gap">
                {current.who
                  .filter((id) => current.people[id].distance > SURE)
                  .map((id) => (
                    <button key={id} className="btn yes sm" onClick={() => confirm(current, id)}>
                      <Check /> {solo ? "Yes, that's me" : `Yes, that's ${byId[id].name}`}
                    </button>
                  ))}
                <button className="btn ghost sm" onClick={() => hide(current.file.id)}>
                  {solo ? 'Not me' : 'Hide'}
                </button>
                {!current.file.local && (
                  <a className="btn ghost sm" href={driveViewUrl(current.file.id)} target="_blank" rel="noreferrer">
                    <ExternalLink /> Drive
                  </a>
                )}
                <button className="btn primary sm" onClick={() => downloadOne(current.file)}>
                  <Download /> {canShareToPhotos ? 'Save' : 'Original'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
