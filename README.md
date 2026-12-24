# Family History Archive

Passphrase-protected static family history portal for GitHub Pages. The repository is public, so the tree, heritage charts, locations map, narrative history, Contribute page, PDF compendium, and GEDCOM file are stored only as AES-256-GCM ciphertext. The browser decrypts them after a visitor enters the family passphrase. Nothing in this repository contains the passphrase or the plaintext records.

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
- **Heritage** — pie charts and summaries calculated in the browser from the decrypted GEDCOM file
- **Locations Map** — interactive map of documented places
- **Full History** — full narrative history
- **Contribute** — email corrections, missing relatives, dates, places, stories, photos, or scanned records, and review the family submission log
- **Download PDF (30 pp.)** — decrypts and downloads the compendium
- **Download GEDCOM** — decrypts and downloads the GEDCOM file
- **Lock** — clears the remembered session and returns to the passphrase screen

On a wide screen those actions stay in the top bar. On a narrow or portrait phone the top bar shrinks to a single row with a menu button and the current section name. Open the menu to reach the same archive actions in a side drawer. In the Family Tree view, search and filters sit behind a **Filters** button so the tree can use most of the portrait screen.

**Remember on this device** stores the passphrase in that browser’s `localStorage` only. **Lock** removes it.

The locations map loads Leaflet and keyless Esri ArcGIS Online street, topographic, and satellite tiles in the browser after unlock.

GitHub Pages caches `index.html`, `styles.css`, `app.js`, and the encrypted payloads for about 10 minutes. After each deploy, bump the asset version so Safari and mobile browsers do not keep an older `app.js` while loading a newer page:

1. Change `?v=16` on the stylesheet and script tags in `index.html`.
2. Keep the `ASSET_VERSION` fallback in `app.js` on the same value.

`app.js` reads the version from its own script URL and appends it to every `./data/*.enc` fetch.

## Re-encrypt updated files

Keep plaintext sources out of git. Put updated files in a local `private/` folder (gitignored) using these names:

- `private/family-tree.html`
- `private/family-history.html`
- `private/heritage.html`
- `private/map-locations-source.tsx` or an already built `private/map.html`
- `private/compendium.pdf`
- `private/family.ged`
- `private/contribute.json` (or rebuild it from the gitignored sources)
- `private/submissions-log.json`
- `private/contribute-branches.json`

If the map source changed, rebuild the standalone map page first:

```bash
node scripts/build-map.mjs
```

If the Contribute destination mailbox, family-branch labels, or submission log changed, rebuild that config next:

```bash
CONTRIBUTE_EMAIL=... node scripts/build-contribute.mjs
```

`CONTRIBUTE_EMAIL` is read from the environment only. Keep the destination address, family-branch labels, and log entries in gitignored `private/` files. Tracked portal code contains no destination address.

To add a later submission, append one object to `private/submissions-log.json` with `date`, `submittedBy`, `branch`, `topic`, `notes`, `attachments`, `status` (`Received`, `Researching`, or `Added to Tree`), and `outcome`. Then rebuild and re-encrypt:

```bash
CONTRIBUTE_EMAIL=... node scripts/build-contribute.mjs
SITE_PASSPHRASE=... node scripts/encrypt.mjs --only contribute.html.enc
```

Then encrypt every payload:

```bash
SITE_PASSPHRASE=... node scripts/encrypt.mjs
```

The encrypt script reads the passphrase from `SITE_PASSPHRASE` only. It writes:

- `data/tree.html.enc`
- `data/heritage.html.enc`
- `data/history.html.enc`
- `data/map.html.enc`
- `data/compendium.pdf.enc`
- `data/family.ged.enc`
- `data/contribute.html.enc`

After unlock, the portal decrypts `data/heritage.html.enc` and `data/family.ged.enc`, mounts the Heritage page in its tab, and posts the GEDCOM text into that iframe. The Heritage page can also request the GEDCOM with a `REQUEST_GEDCOM` message if it loads before the parent posts `LOAD_GEDCOM`. Updating `data/family.ged.enc` is enough for the Heritage charts to recalculate on the next unlock.

To encrypt only the Contribute payload, without rewriting the other ciphertext files:

```bash
SITE_PASSPHRASE=... node scripts/encrypt.mjs --only contribute.html.enc
```

Optional: set `SITE_SOURCE_DIR` if the plaintext files live somewhere other than `private/`. Set `SITE_MAP_SOURCE` if the locations dataset is not at `private/map-locations-source.tsx`.

Commit only the `.enc` blobs (and any portal code changes). When portal HTML, CSS, or JavaScript changes, bump the asset version described above. Do not commit `private/`, the original HTML/PDF/GEDCOM/map source files, the destination email, or the passphrase.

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
