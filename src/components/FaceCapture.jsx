import { useCallback, useEffect, useRef, useState } from 'react'
import { distance, faceInVideo, facesIn, faceThumb, SURE } from '../lib/faces.js'
import { Camera, Spinner, Upload } from './Icons.jsx'

export const SHOTS = 6
export const MIN_SHOTS = 3
const SAME_PERSON = 0.6 // a new shot must be at least this close to one of the person's others

const basePitch = (shots) => shots[0]?.pitch ?? 0.45
const POSES = [
  { title: 'Look straight at the camera', hint: 'Relaxed face, eyes on the lens.', check: (f) => Math.abs(f.yaw) < 0.08 },
  { title: 'Turn your head a little to one side', hint: 'About a quarter turn, keep both eyes visible.', check: (f) => Math.abs(f.yaw) > 0.1 },
  {
    title: 'Now turn to the other side',
    hint: 'Same amount, the other way.',
    check: (f, s) => Math.abs(f.yaw) > 0.1 && (!s[1] || Math.sign(f.yaw) !== Math.sign(s[1].yaw)),
  },
  { title: 'Tilt your chin up a little', hint: 'Like looking at something on a high shelf.', check: (f, s) => Math.abs(f.yaw) < 0.12 && f.pitch < basePitch(s) - 0.04 },
  { title: 'Tilt your chin down a little', hint: 'Like reading your phone.', check: (f, s) => Math.abs(f.yaw) < 0.12 && f.pitch > basePitch(s) + 0.04 },
  { title: 'Big smile!', hint: 'Photos of you are mostly smiling ones.', check: (f) => Math.abs(f.yaw) < 0.12 },
]

async function fileToCanvas(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale)
  c.height = Math.round(bmp.height * scale)
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  return c
}

/**
 * Guided selfies for one person.
 * shots: array of SHOTS (null = empty). others: [{name, shots}] of the other people,
 * so a shot that is really someone else's face is refused.
 */
export default function FaceCapture({ name, onName, shots, setShots, others, modelsReady, isFirst, children }) {
  const [active, setActive] = useState(() => {
    const i = shots.findIndex((s) => !s)
    return i
  })
  const [cam, setCam] = useState('off') // off | starting | on | denied | none
  const [live, setLive] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [flash, setFlash] = useState(0)
  const [auto, setAuto] = useState(true)
  const [hold, setHold] = useState(0)

  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const holdStart = useRef(0)
  const cooldown = useRef(0)
  const fileRef = useRef(null)

  const filled = shots.filter(Boolean).length
  const pose = POSES[active]

  // ---- camera ----
  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) return setCam('none')
    setCam('starting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
      setCam('on')
    } catch (e) {
      setCam(e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'none' : 'denied')
    }
  }, [])

  useEffect(() => {
    startCamera()
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [startCamera])

  // ---- live face check ----
  useEffect(() => {
    if (cam !== 'on' || !modelsReady) return
    let stopped = false
    let timer
    const tick = async () => {
      const v = videoRef.current
      if (v && v.readyState >= 2 && v.videoWidth) {
        try {
          const r = await faceInVideo(v)
          if (!stopped) setLive({ ...r, vw: v.videoWidth })
        } catch {
          /* skip frame */
        }
      }
      if (!stopped) timer = setTimeout(tick, 150)
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [cam, modelsReady])

  const size = live?.count === 1 ? live.box.width / live.vw : 0
  const liveState = !live || live.count === 0 ? 'none' : live.count > 1 ? 'many' : size < 0.15 ? 'far' : size > 0.72 ? 'near' : 'ok'
  const poseOk = liveState === 'ok' && pose && pose.check(live, shots)
  const liveText = {
    none: modelsReady ? 'Looking for a face…' : 'Loading face models…',
    many: 'One face at a time, please',
    far: 'Come a little closer',
    near: 'Move back a little',
    ok: poseOk ? 'Perfect, hold it…' : pose?.title,
  }[liveState]

  // ---- checking a new shot ----
  // returns an error message, or null if the shot is fine for this person
  const problemWith = useCallback(
    (shot, current, slot) => {
      for (const o of others) {
        const ds = o.shots.filter(Boolean).map((s) => distance(s.descriptor, shot.descriptor))
        if (ds.length && Math.min(...ds) < SURE) return `That looks like ${o.name}. Make sure it's ${name || 'the right person'} in front of the camera.`
      }
      const mine = current.filter((s, i) => s && i !== slot)
      if (mine.length && Math.min(...mine.map((o) => distance(o.descriptor, shot.descriptor))) > SAME_PERSON)
        return "That doesn't look like the same person as the other photos. Try again."
      return null
    },
    [others, name],
  )

  const capture = useCallback(async () => {
    const v = videoRef.current
    if (busy || !v || !v.videoWidth || active < 0) return
    setBusy(true)
    setMsg(null)
    setFlash((n) => n + 1)
    holdStart.current = 0
    setHold(0)
    try {
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      c.getContext('2d').drawImage(v, 0, 0)
      const faces = await facesIn(c)
      if (!faces.length) {
        setMsg({ kind: 'error', text: "Couldn't see a face clearly. Face the light and try again." })
        return
      }
      const f = faces[0]
      const shot = { descriptor: Array.from(f.descriptor), thumb: faceThumb(c, f.box), mirror: true, yaw: live?.yaw ?? 0, pitch: live?.pitch ?? 0.45 }
      const problem = problemWith(shot, shots, active)
      if (problem) {
        setMsg({ kind: 'error', text: problem })
        return
      }
      const next = shots.slice()
      next[active] = shot
      setShots(next)
      setActive(next.findIndex((s) => !s))
    } finally {
      cooldown.current = performance.now() + 1300
      setBusy(false)
    }
  }, [busy, active, live, shots, setShots, problemWith])

  // auto-capture: hold the pose for a second
  useEffect(() => {
    if (!auto || busy || active < 0 || !poseOk || performance.now() < cooldown.current) {
      holdStart.current = 0
      setHold(0)
      return
    }
    const now = performance.now()
    if (!holdStart.current) holdStart.current = now
    const p = Math.min(1, (now - holdStart.current) / 1000)
    setHold(p)
    if (p >= 1) capture()
  }, [live, auto, busy, active, poseOk, capture])

  // ---- upload instead ----
  async function onFiles(list) {
    const files = Array.from(list || [])
    if (!files.length) return
    setBusy(true)
    setMsg({ kind: 'busy', text: `Reading ${files.length} photo${files.length > 1 ? 's' : ''}…` })
    let added = 0
    let skipped = 0
    let lastProblem = ''
    const cur = shots.slice()
    for (const file of files) {
      const slot = cur.findIndex((s) => !s)
      if (slot === -1) break
      try {
        const c = await fileToCanvas(file)
        const faces = await facesIn(c)
        if (!faces.length) {
          skipped++
          lastProblem = 'No clear face found.'
          continue
        }
        const f = faces[0]
        const shot = { descriptor: Array.from(f.descriptor), thumb: faceThumb(c, f.box), mirror: false, yaw: 0, pitch: 0.45 }
        const problem = problemWith(shot, cur, slot)
        if (problem) {
          skipped++
          lastProblem = problem.startsWith('That looks like') ? `${problem.split('.')[0]}.` : 'Looks like a different person.'
          continue
        }
        cur[slot] = shot
        added++
      } catch (e) {
        console.warn('FindMyPics: could not read', file.name, e)
        skipped++
        lastProblem = "Couldn't read the file."
      }
    }
    setShots(cur)
    setActive(cur.findIndex((s) => !s))
    setBusy(false)
    setMsg(
      skipped
        ? { kind: 'error', text: `Added ${added}, skipped ${skipped}. ${lastProblem}` }
        : { kind: 'ok', text: `Added ${added} photo${added === 1 ? '' : 's'}.` },
    )
    if (fileRef.current) fileRef.current.value = ''
  }

  return (
    <section className="face-step fade-in">
      <div className="cam-col">
        <div className={`cam state-${liveState} ${poseOk ? 'pose-ok' : ''}`}>
          <video ref={videoRef} autoPlay playsInline muted className="mirror" />
          {cam === 'on' && <div className="oval" />}
          {cam === 'on' && <div className="cam-hint">{liveText}</div>}
          {flash > 0 && <div key={flash} className="flash" />}
          {cam !== 'on' && (
            <div className="cam-empty">
              {cam === 'starting' && (
                <>
                  <Spinner size={28} />
                  <p>Starting camera…</p>
                </>
              )}
              {cam === 'off' && (
                <button className="btn primary" onClick={startCamera}>
                  <Camera /> Turn on camera
                </button>
              )}
              {cam === 'denied' && (
                <>
                  <p>Camera access was blocked.</p>
                  <p className="muted small">Allow the camera in your browser's address bar, or upload photos instead.</p>
                  <button className="btn ghost" onClick={startCamera}>
                    Try again
                  </button>
                </>
              )}
              {cam === 'none' && (
                <>
                  <p>No camera found.</p>
                  <p className="muted small">Upload 3–6 photos instead.</p>
                </>
              )}
            </div>
          )}
        </div>

        <div className="cam-controls">
          <label className="toggle">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span>Auto-capture</span>
          </label>
          <button
            className={`shutter ${poseOk ? 'ready' : ''}`}
            onClick={capture}
            disabled={cam !== 'on' || busy || active < 0 || !modelsReady}
            aria-label="Take photo"
            style={{ '--hold': hold }}
          >
            <span className="shutter-ring" />
            <span className="shutter-core">{busy ? <Spinner size={22} /> : null}</span>
          </button>
          <button className="btn ghost sm" onClick={() => fileRef.current?.click()} disabled={busy}>
            <Upload /> Upload
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        </div>
      </div>

      <aside className="pose-col">
        <label className="name-field">
          <span>Name</span>
          <input
            value={name}
            onChange={(e) => onName(e.target.value)}
            placeholder={isFirst ? 'Me' : 'e.g. Priya'}
            maxLength={24}
            aria-label="Person's name"
          />
        </label>
        <p className="eyebrow">
          Photo {Math.min(filled + 1, SHOTS)} of {SHOTS}
        </p>
        {active >= 0 ? (
          <>
            <h2 className="pose-title">{pose.title}</h2>
            <p className="muted">{pose.hint}</p>
          </>
        ) : (
          <>
            <h2 className="pose-title">All set!</h2>
            <p className="muted">Six angles. That's plenty to search with.</p>
          </>
        )}

        <div className="slots">
          {POSES.map((p, i) => (
            <button
              key={i}
              className={`slot ${i === active ? 'is-active' : ''} ${shots[i] ? 'is-filled' : ''}`}
              onClick={() => setActive(i)}
              title={shots[i] ? `Retake: ${p.title}` : p.title}
            >
              {shots[i] ? <img src={shots[i].thumb} className={shots[i].mirror ? 'mirror' : ''} alt="" /> : <span>{i + 1}</span>}
            </button>
          ))}
        </div>
        <p className="muted small">Tap a photo to retake it.</p>

        <div className={`form-status ${msg?.kind || ''}`} role="status">
          {msg?.text || ' '}
        </div>

        {children}
      </aside>
    </section>
  )
}
