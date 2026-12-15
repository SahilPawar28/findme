<img src="public/logo.png" width="72" alt="FindMyPics logo">

# FindMyPics: find every photo you're in

Live at **https://findmypics.vercel.app**

Paste a shared Google Drive folder (or pick photos from your device), take 5–6 selfies from different angles,
and FindMyPics finds the photos you're in. Review the matches, then save them to your phone's Photos or download them as a ZIP.

Everything runs in the browser with [`@vladmandic/face-api`](https://github.com/vladmandic/face-api):
no server, no training. Your face never leaves your device.

## Run it

```
npm install
npm run dev
```

Needs a `.env` (see `.env.example`):

```
VITE_GOOGLE_API_KEY=your-key-with-the-Drive-API-enabled
```

The key ends up in the browser, so in Google Cloud Console restrict it to
**Google Drive API** only, and to your site's address (plus `http://localhost:5173`).

## How it works

1. **Photos**: either a Google Drive folder, listed with the Drive API including subfolders (`src/lib/drive.js`),
   shared as *Anyone with the link: Viewer*; or photos from the device: picked files, a picked folder
   (computers), or a drag-and-drop anywhere on the page (`src/lib/local.js`). Local photos are read
   straight from disk and never uploaded.
2. **Faces**: guided selfies (straight, both sides, chin up/down, smile). Each one becomes a
   128-number fingerprint (`src/components/FaceCapture.jsx`). Upload works too.
   Couples and groups add one person at a time, each with a name (`src/components/PeopleStep.jsx`).
   A face that looks like someone already added is refused. Faces can be saved on the device for next time.
3. **Find**: each photo is fetched as a 1600px preview (Google resizes and converts HEIC for us),
   faces are found with SSD MobileNet, and each face is matched to the one person it looks most like (`src/lib/scan.js`).
   For a group, the results can be filtered: All, only A, only B, A & B together, and so on.
   "Only them" means nobody else from the group is in the photo; strangers don't count.
   Deep scan also searches each quarter of the photo up close, to catch small faces in group shots.
   - distance ≤ 0.45: **✓ You**
   - distance ≤ 0.50: **Maybe**
   - "Loose" mode shows up to 0.55
   - **Yes, that's me** on a Maybe photo makes it a sure match and adds that face to the person's
     references (saved with the face, up to 24). The next scan then also finds photos with the same
     look, such as a beard or glasses that weren't in the selfies.
4. **Download**: the original files are zipped in the browser (`src/lib/zip.js`).
   On phones, **Save to Photos** fetches the originals and opens the share sheet
   ("Save Images" on iPhone, "Save to Photos/Gallery" on Android). It takes two taps because
   browsers only allow the share sheet right after a tap.

## Install as an app (PWA)

`public/manifest.webmanifest` and `public/sw.js` make it installable (Chrome/Edge show an
**Install app** button; on iPhone use Share → Add to Home Screen). The service worker caches the
app and the 13 MB of face models, so repeat visits start instantly and photos from the device
work offline. It only runs in production builds (`npm run build`). Drive and Google image
requests are never cached. Bump `VERSION` in `sw.js` to force everyone onto fresh files.

Icons in `public/icons` are generated from the logo, including maskable ones for Android.

## Deploy

```
vercel deploy --prod
```

Set `VITE_GOOGLE_API_KEY` in the Vercel project's environment variables (it's read at build time).

`face-api.js` is loaded as a plain `<script>` from `public/vendor` because Vite breaks its bundle.
The models live in `public/models`.

The old Streamlit/DeepFace version is in `legacy-streamlit/`.
