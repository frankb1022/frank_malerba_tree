# Contribute Worker

This Cloudflare Worker receives family notes from the unlocked Contribute tab and stores them in a **private** GitHub repository. It is meant for the free Cloudflare Workers plan. No secrets belong in git.

The public site never sees the GitHub token. The browser sends a passphrase-derived archive token, not the family passphrase.

## What you need

- A free Cloudflare account
- Node.js 18 or newer
- A GitHub account that can create a private repository and a fine-grained personal access token

## 5-minute deploy

### 1. Create the private submissions repository

1. On GitHub, create a **new private** repository for family submissions.
2. Leave it empty except for a `main` branch. A README is fine.
3. Copy the repository name. You will store that name as a Worker secret, not in this public site repository.

### 2. Create a fine-grained GitHub token

1. Open GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Generate a token that can access **only** the private submissions repository.
3. Give it:
   - **Contents:** Read and write
   - **Pull requests:** Read and write
4. Copy the token. You will paste it into Cloudflare, not into git.

### 3. Compute `AUTH_TOKEN_HASH`

From the site repository root, with the family passphrase in the environment only:

```bash
SITE_PASSPHRASE=... node scripts/compute-auth-hash.mjs
```

The script prints one SHA-256 hex string. That string is `AUTH_TOKEN_HASH`. Do not commit the passphrase or the derived token.

### 4. Deploy the Worker

From this `worker/` folder:

```bash
npx wrangler login
npx wrangler deploy
```

You can also paste `worker/index.js` into the Cloudflare dashboard as a new Worker.

### 5. Set Worker secrets

In the dashboard, open the Worker → **Settings → Variables and Secrets**, or use Wrangler:

```bash
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put AUTH_TOKEN_HASH
npx wrangler secret put GITHUB_REPO
```

Optional:

```bash
npx wrangler secret put GITHUB_OWNER
npx wrangler secret put TURNSTILE_SECRET
```

`GITHUB_OWNER` defaults to `frankb1022` if you skip that secret. `GITHUB_REPO` is required and must be the private submissions repository name.

For local browser testing only, set `ALLOW_LOCAL_ORIGIN` to `true`. Leave it `false` on the live Worker.

If you use Cloudflare Turnstile, put the site key in `contribute-config.json` and the secret on the Worker.

### 6. Point the site at the Worker

Copy the Worker URL Cloudflare shows, for example `https://family-archive-contribute.<your-subdomain>.workers.dev`.

Edit the public site file `contribute-config.json`:

```json
{
  "workerUrl": "https://family-archive-contribute.<your-subdomain>.workers.dev",
  "turnstileSiteKey": ""
}
```

Commit that one-line URL change. You do **not** need to re-encrypt the archive.

Until `workerUrl` is filled in, the Contribute tab shows a **Setup pending** message.

## What a submission stores

Each accepted note creates branch `submission/YYYY-MM-DD-<shortid>` and a pull request titled `Submission: <topic> (<submitter>)`.

On that branch:

- `submissions/<id>/submission.md` — readable summary
- `submissions/<id>/metadata.json` — inventory fields
- `submissions/<id>/files/<name>` — original file
- `submissions/<id>/files/<name>.b64` — base64 copy for automated research

The Contribute inventory marks a note:

- **Submitted** while the pull request is open
- **Researching** if the pull request is labeled `researching`
- **Added to Tree** after the pull request is merged

## Local checks

```bash
node --test worker/index.test.mjs
```
