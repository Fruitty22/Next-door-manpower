# NEXT DOOR MANPOWER — Prototype

Manpower, events and pay tracker for temporary event crews.
Plain HTML/CSS/JS: no build step, no server, no database (yet).

## Folder layout (keep it exactly like this)

```
next-door-manpower/
├── index.html
├── style.css
├── app.js
├── sample-data.js          ← 300-person test data (delete the line in index.html for a clean start)
├── manifest.webmanifest    ← makes it installable on phones
├── sw.js                   ← offline support
├── README.md
└── icons/
    ├── icon-192.png
    ├── icon-512.png
    ├── maskable-512.png
    ├── apple-touch-icon.png
    └── favicon-32.png
```

## Put it online (same route as Project ARGUS: GitHub → Vercel)

1. **GitHub:** create a new repository, e.g. `next-door-manpower` (Private is fine).
   Click **Add file → Upload files**, drag in everything above **including the `icons` folder**, then **Commit changes**.
2. **Vercel:** **Add New… → Project**, then **Import** the `next-door-manpower` repo.
   - Framework Preset: **Other**
   - Build Command: *leave empty*
   - Output Directory: *leave empty*

   Click **Deploy**. In about 30 seconds you get a link like `https://next-door-manpower.vercel.app`.
3. **Updating:** change a file and commit it to GitHub. Vercel redeploys on its own, and phones pick up the new version the next time the app is opened.

> No Vercel? Netlify works too: go to app.netlify.com/drop and drag the whole folder in.

## Install it on a phone (like an app)

- **iPhone (Safari):** open the link → **Share** → **Add to Home Screen**.
- **Android (Chrome):** open the link → **⋮** menu → **Install app** (or *Add to Home screen*).

It opens full screen with the ND icon, and keeps working offline once it has been opened.

## Prototype limits (say this to the client)

| What | Now (prototype) | Later (real version) |
|---|---|---|
| Data | Saved **in each browser / phone separately** | Shared online database (e.g. Supabase, like ARGUS) |
| Users | No login | Logins for each manager |
| Test data | 300 fake people load on first visit | Real staff imported via CSV |
| Excel export | Needs internet (loads the Excel library) | Same |

- What you add on your laptop will **not** appear on your phone. Each device has its own copy.
- **Settings → Backup (.json)** downloads a copy, and **Restore** loads it on another device.
- **Settings → Load 300-person sample** resets the demo data before a client meeting.
