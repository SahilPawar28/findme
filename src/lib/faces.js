// Face detection + recognition, all in the browser (nothing is uploaded).
// Each face becomes a "fingerprint" of 128 numbers; the same person's
// fingerprints sit close together.
// face-api's bundle breaks when Vite re-processes it, so it is loaded as a
// plain <script> from public/vendor and used through window.faceapi.
let faceapi
let scriptLoading = null
function loadScript() {
  scriptLoading ||= new Promise((res, rej) => {
    if (window.faceapi) return res(window.faceapi)
    const s = document.createElement('script')
    s.src = '/vendor/face-api.js'
    s.onload = () => res(window.faceapi)
    s.onerror = () => rej(new Error('face-api failed to load'))
    document.head.appendChild(s)
  }).then((f) => (faceapi = f))
  return scriptLoading
}

const MODEL_URL = '/models'

// Distance rules (lower = more alike)
export const SURE = 0.45 // confident it's you
export const MAYBE = 0.5 // probably you
export const KEEP = 0.56 // kept so the strictness slider can loosen a little

let loading = null
export function loadFaceModels() {
  loading ||= loadScript().then(() =>
    Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL), // accurate: photos
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL), // fast: live camera
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ]),
  )
  return loading
}

/**
 * The GPU compiles its shaders on first use, which stalls the first photo
 * for several seconds. Run each model once on a blank image in advance.
 */
let warming = null
export function warmUp() {
  warming ||= loadFaceModels().then(async () => {
    const c = document.createElement('canvas')
    c.width = c.height = 160
    c.getContext('2d').fillRect(0, 0, 160, 160)
    await faceapi.detectAllFaces(c, new faceapi.SsdMobilenetv1Options()).withFaceLandmarks().withFaceDescriptors()
    await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: 320 })).withFaceLandmarks()
    // landmarks + fingerprint only run when a face is found, so warm them directly
    await faceapi.nets.faceLandmark68Net.detectLandmarks(c)
    await faceapi.computeFaceDescriptor(c)
  })
  return warming
}

const plainBox = (b, dx = 0, dy = 0) => ({ x: b.x + dx, y: b.y + dy, width: b.width, height: b.height })

/** All faces in an image/canvas: [{box, score, descriptor}] biggest first. */
export async function facesIn(input, minConfidence = 0.5, dx = 0, dy = 0) {
  await loadFaceModels()
  const res = await faceapi
    .detectAllFaces(input, new faceapi.SsdMobilenetv1Options({ minConfidence }))
    .withFaceLandmarks()
    .withFaceDescriptors()
  return res
    .map((r) => ({ box: plainBox(r.detection.box, dx, dy), score: r.detection.score, descriptor: r.descriptor }))
    .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
}

/**
 * Faces in a big photo, including small faces in group shots.
 * The detector shrinks every input to 512px, so small faces vanish on a
 * full photo. Deep mode also scans four overlapping quarters at higher zoom.
 */
export async function facesDeep(canvas, deep = true) {
  const all = await facesIn(canvas)
  const W = canvas.width
  const H = canvas.height
  if (!deep || Math.max(W, H) < 900) return all
  const tw = Math.round(W * 0.6)
  const th = Math.round(H * 0.6)
  const tile = document.createElement('canvas')
  tile.width = tw
  tile.height = th
  const ctx = tile.getContext('2d')
  for (const [x, y] of [[0, 0], [W - tw, 0], [0, H - th], [W - tw, H - th]]) {
    ctx.clearRect(0, 0, tw, th)
    ctx.drawImage(canvas, x, y, tw, th, 0, 0, tw, th)
    const found = await facesIn(tile, 0.45, x, y)
    for (const f of found) if (f.box.width >= 20) all.push(f)
  }
  return all
}

/**
 * The main face in a live video frame, plus a rough head angle.
 * yaw: 0 = facing camera, sign = which way the head is turned.
 * pitch: nose height between eyes and chin (bigger = chin down).
 */
export async function faceInVideo(video) {
  await loadFaceModels()
  const all = await faceapi
    .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
  if (!all.length) return { count: 0 }
  const r = all.sort((a, b) => b.detection.box.area - a.detection.box.area)[0]
  const p = r.landmarks.positions
  const jawL = p[0]
  const jawR = p[16]
  const nose = p[30]
  const chin = p[8]
  const eyeY = (p[36].y + p[45].y) / 2
  const yaw = (nose.x - jawL.x) / (jawR.x - jawL.x) - 0.5
  const pitch = (nose.y - eyeY) / (chin.y - eyeY)
  return { count: all.length, box: plainBox(r.detection.box), yaw, pitch }
}

export function distance(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2
  return Math.sqrt(s)
}

/** Closest distance from one face to any of your reference faces. */
export function bestDistance(descriptor, refs) {
  let best = Infinity
  for (const r of refs) best = Math.min(best, distance(descriptor, r))
  return best
}

/** Square crop (data URL) around a face. */
export function faceThumb(img, box, size = 160) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const side = Math.max(box.width, box.height) * 1.5
  const sx = box.x + box.width / 2 - side / 2
  const sy = box.y + box.height / 2 - side / 2
  c.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, size, size)
  return c.toDataURL('image/jpeg', 0.8)
}
