# Family History Archive

Passphrase-protected static family history portal for GitHub Pages. The repository is public, so the tree, locations map, narrative history, PDF compendium, and GEDCOM file are stored only as AES-256-GCM ciphertext. The browser decrypts them after a visitor enters the family passphrase. Nothing in this repository contains the passphrase or the plaintext records.

## Turn on GitHub Pages

1. Merge this work to `main` if it is still on a pull-request branch.
2. Open the repository on GitHub.
3. Go to **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
5. Set **Branch** to **main** and folder to **/ (root)**, then save.
6. Wait for the Pages deployment to finish. The live URL is the `github.io` address GitHub shows on that Pages settings screen.

Search engines are discouraged with `robots.txt` and a `noindex, nofollow` robots meta tag. That is hygiene, not access control. The encryption is the access control.

## View the archive

Open the Pages URL, enter the family passphrase, and use the top bar:

- **Family Tree** — interactive tree
- **Locations Map** — interactive map of documented places
- **Full History** — full narrative history
- **Contribute** — share a story, correction, or document, and review the uploaded-notes inventory
- **Download PDF (28 pp.)** — decrypts and downloads the compendium
- **Download GEDCOM** — decrypts and downloads the GEDCOM file
- **Lock** — clears the remembered session and returns to the passphrase screen

**Remember on this device** stores the passphrase in that browser’s `localStorage` only. **Lock** removes it.

The locations map loads Leaflet and keyless Esri ArcGIS Online street, topographic, and satellite tiles in the browser after unlock.

## Re-encrypt updated files

Keep plaintext sources out of git. Put updated files in a local `private/` folder (gitignored) using these names:

- `private/family-tree.html`
- `private/family-history.html`
- `private/map-locations-source.tsx` or an already built `private/map.html`
- `private/compendium.pdf`
- `private/family.ged`
- `private/contribute.html` (or rebuild it from the tracked template)

If the map source changed, rebuild the standalone map page first:

```bash
node scripts/build-map.mjs
```

If the Contribute page or family-line labels changed, rebuild that page next:

```bash
node scripts/build-contribute.mjs
```

Real family-line labels belong in gitignored `private/contribute-branches.json`. The tracked template uses generic line names so the public repository stays free of plaintext family records.

Then encrypt every payload:

```bash
SITE_PASSPHRASE=... node scripts/encrypt.mjs
```

To encrypt only the Contribute page, without rewriting the other ciphertext files:

```bash
SITE_PASSPHRASE=... node scripts/encrypt.mjs --only contribute.html.enc
```

The encrypt script reads the passphrase from `SITE_PASSPHRASE` only. It writes:

- `data/tree.html.enc`
- `data/history.html.enc`
- `data/map.html.enc`
- `data/compendium.pdf.enc`
- `data/family.ged.enc`
- `data/contribute.html.enc`

The Contribute tab reads `contribute-config.json` for the Worker URL. After the Worker is deployed, paste that URL into `workerUrl`. That edit does not require re-encrypting the archive. Deployment steps are in `worker/README.md`.

Optional: set `SITE_SOURCE_DIR` if the plaintext files live somewhere other than `private/`. Set `SITE_MAP_SOURCE` if the locations dataset is not at `private/map-locations-source.tsx`.

Commit only the `.enc` blobs (and any portal code changes). Do not commit `private/`, the original HTML/PDF/GEDCOM/map source files, or the passphrase.

Each blob uses PBKDF2-SHA256 with 600,000 iterations, a random 16-byte salt, and a random 12-byte IV. The on-disk layout is:

```
magic "FHE1" | version | kdf id | iterations (uint32 BE) | salt (16) | iv (12) | ciphertext || GCM tag
```

## Local preview

From the repository root:

```bash
python3 -m http.server 8080
```

Then open `http://127.0.0.1:8080/`.
