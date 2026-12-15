import { useState } from 'react'
import FaceCapture, { MIN_SHOTS, SHOTS } from './FaceCapture.jsx'
import { ArrowLeft, ArrowRight, Close } from './Icons.jsx'

const SAVE_KEY = 'findme.people.v2'
const MAX_LEARNED = 24 // faces confirmed with "Yes, that's me", per person
const OLD_KEY = 'findme.face.v1' // single-person format from before groups
export const PERSON_COLORS = ['#38b6ff', '#ffb547', '#ff6fa8', '#a48bff', '#3ddc84', '#ff8a3d', '#f5e663', '#2bd4cf']

const uid = () => Math.random().toString(36).slice(2, 9)
const pad = (shots) => [...shots, ...Array(SHOTS).fill(null)].slice(0, SHOTS)
const count = (p) => p.shots.filter(Boolean).length
const newPerson = (i) => ({ id: uid(), name: i === 0 ? 'Me' : '', shots: Array(SHOTS).fill(null) })
const displayName = (p, i) => p.name.trim() || (i === 0 ? 'Me' : `Person ${i + 1}`)

/** Remember a face the user confirmed in the results, so later scans recognise them better. Only for saved people. */
export function saveLearned(personId, descriptor) {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY))
    const p = Array.isArray(s) && s.find((x) => x.id === personId)
    if (!p) return false
    p.learned = [...(p.learned || []), Array.from(descriptor)].slice(-MAX_LEARNED)
    localStorage.setItem(SAVE_KEY, JSON.stringify(s))
    return true
  } catch {
    return false
  }
}

function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY))
    if (Array.isArray(s) && s.length) return s.map((p) => ({ ...p, shots: pad(p.shots) }))
    const old = JSON.parse(localStorage.getItem(OLD_KEY))
    if (Array.isArray(old) && old.length >= MIN_SHOTS) return [{ id: uid(), name: 'Me', shots: pad(old) }]
  } catch {
    /* ignore broken storage */
  }
  return null
}

export default function PeopleStep({ modelsReady, onBack, onDone }) {
  const [people, setPeople] = useState(() => loadSaved() || [newPerson(0)])
  const [editing, setEditing] = useState(() => (loadSaved() ? -1 : 0)) // -1 = list view
  const [remember, setRemember] = useState(true)

  const ready = people.filter((p) => count(p) >= MIN_SHOTS)
  const update = (i, patch) => setPeople((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)))

  function addPerson() {
    setPeople((ps) => [...ps.filter((p) => count(p) > 0), newPerson(ps.length)])
    setEditing(people.filter((p) => count(p) > 0).length)
  }

  function remove(i) {
    const next = people.filter((_, j) => j !== i)
    setPeople(next.length ? next : [newPerson(0)])
    if (!next.length) setEditing(0)
  }

  function finish() {
    const list = people.filter((p) => count(p) >= MIN_SHOTS)
    if (remember) {
      try {
        const slim = list.map((p, i) => ({
          id: p.id,
          name: displayName(p, i),
          shots: p.shots.filter(Boolean).map(({ descriptor, thumb, mirror }) => ({ descriptor, thumb, mirror })),
          learned: p.learned || [],
        }))
        localStorage.setItem(SAVE_KEY, JSON.stringify(slim))
        localStorage.removeItem(OLD_KEY)
      } catch {
        /* storage full or blocked */
      }
    } else {
      localStorage.removeItem(SAVE_KEY)
      localStorage.removeItem(OLD_KEY)
    }
    onDone(
      list.map((p, i) => {
        const first = p.shots.find(Boolean)
        return {
          id: p.id,
          name: displayName(p, i),
          color: PERSON_COLORS[i % PERSON_COLORS.length],
          thumb: first.thumb,
          mirror: first.mirror,
          refs: [...p.shots.filter(Boolean).map((s) => s.descriptor), ...(p.learned || []).map((d) => new Float32Array(d))],
        }
      }),
    )
  }

  const rememberToggle = (
    <label className="toggle">
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      <span>Remember {people.length > 1 ? 'these faces' : 'my face'} on this device</span>
    </label>
  )

  // ---- capturing one person ----
  if (editing >= 0 && people[editing]) {
    const p = people[editing]
    const enough = count(p) >= MIN_SHOTS
    const others = people.map((o, j) => ({ name: displayName(o, j), shots: o.shots })).filter((_, j) => j !== editing)
    return (
      <>
        {people.length > 1 && (
          <PeopleStrip people={people} editing={editing} onPick={setEditing} onList={() => setEditing(-1)} />
        )}
        <FaceCapture
          key={p.id}
          name={p.name}
          onName={(name) => update(editing, { name })}
          shots={p.shots}
          setShots={(shots) => update(editing, { shots })}
          others={others}
          modelsReady={modelsReady}
          isFirst={editing === 0}
        >
          {rememberToggle}
          <div className="capture-actions">
            <button className="btn ghost" onClick={() => (people.length > 1 || count(p) > 0 ? setEditing(-1) : onBack())}>
              <ArrowLeft /> {people.length > 1 || count(p) > 0 ? 'People' : 'Back'}
            </button>
            <button className="btn ghost" disabled={!enough} onClick={addPerson} title="Searching as a couple or a group? Add the others too.">
              + Add person
            </button>
            <button className="btn primary lg wide" disabled={!enough} onClick={finish}>
              {enough ? (
                <>
                  Find {ready.length > 1 ? 'our' : 'my'} photos <ArrowRight />
                </>
              ) : (
                `Take ${MIN_SHOTS - count(p)} more`
              )}
            </button>
          </div>
        </FaceCapture>
      </>
    )
  }

  // ---- list of people ----
  return (
    <section className="panel people fade-in">
      <p className="eyebrow">Who are we looking for?</p>
      <h2>{people.length > 1 ? 'Your group' : 'Welcome back'}</h2>
      <p className="muted">
        {people.length > 1
          ? "Each person's photos can be filtered on their own or together."
          : 'Your face is saved on this device. Searching as a couple or a group? Add the others.'}
      </p>

      <div className="people-grid">
        {people.map((p, i) => {
          const first = p.shots.find(Boolean)
          return (
            <div key={p.id} className="person-card" style={{ '--pc': PERSON_COLORS[i % PERSON_COLORS.length] }}>
              <button className="person-main" onClick={() => setEditing(i)} title="Edit photos">
                {first ? <img src={first.thumb} className={`avatar lg ${first.mirror ? 'mirror' : ''}`} alt="" /> : <span className="avatar lg blank">?</span>}
                <strong>{displayName(p, i)}</strong>
                <span className={`small ${count(p) >= MIN_SHOTS ? 'muted' : 'warn'}`}>
                  {count(p) >= MIN_SHOTS ? `${count(p)} photos` : `needs ${MIN_SHOTS - count(p)} more`}
                  {p.learned?.length > 0 && ` · +${p.learned.length} learned`}
                </span>
              </button>
              <button className="person-x" onClick={() => remove(i)} title={`Remove ${displayName(p, i)}`}>
                <Close />
              </button>
            </div>
          )
        })}
        <button className="person-card add" onClick={addPerson}>
          <span className="avatar lg blank">+</span>
          <strong>Add person</strong>
          <span className="small muted">partner, friend…</span>
        </button>
      </div>

      {rememberToggle}

      <div className="row gap wrap">
        <button className="btn ghost" onClick={onBack}>
          <ArrowLeft /> Back
        </button>
        <button className="btn primary lg grow" disabled={!ready.length} onClick={finish}>
          Find {ready.length > 1 ? `photos of ${ready.length} people` : 'my photos'} <ArrowRight />
        </button>
      </div>
      {ready.length < people.length && ready.length > 0 && (
        <p className="muted small">People with fewer than {MIN_SHOTS} photos are left out of the search.</p>
      )}
    </section>
  )
}

function PeopleStrip({ people, editing, onPick, onList }) {
  return (
    <div className="people-strip">
      {people.map((p, i) => {
        const first = p.shots.find(Boolean)
        return (
          <button key={p.id} className={`strip-chip ${i === editing ? 'on' : ''}`} style={{ '--pc': PERSON_COLORS[i % PERSON_COLORS.length] }} onClick={() => onPick(i)}>
            {first ? <img src={first.thumb} className={`avatar ${first.mirror ? 'mirror' : ''}`} alt="" /> : <span className="avatar blank">?</span>}
            {displayName(p, i)}
          </button>
        )
      })}
      <button className="link-btn small" onClick={onList}>
        See all
      </button>
    </div>
  )
}
