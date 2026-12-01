# Transmission Crew Field Audit Checklist (PWA)

Static, self-contained app. Files: index.html (inline CSS/JS), manifest.json, sw.js (offline), icon-180/192/512.png.
Source for edits is in app-src/ (data.js = checklist items and citations, app.js, style.css, template.html).
Rebuild index.html after edits:  python3 app-src/build.py   (then bump CACHE in sw.js so phones pick up the update).

## Host (needs a GitHub login; not done yet)
Any static HTTPS host works. For GitHub Pages: create a public repo, push these files to the root of main, enable Pages (main / root).
The app uses relative paths, so it works from a subpath like https://USER.github.io/REPO/.

## Install on iPhone
Open the URL in Safari, tap Share, choose Add to Home Screen, tap Add.

Photos on checklist items are stored in IndexedDB on the device (not in localStorage). Rebuild after edits, then bump CACHE in sw.js.
