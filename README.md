# Pain in Motion — Newsletter Card Studio

Live profile card builder for the **Pain in Motion (PAIN)** monthly newsletter at VUB:
- **Live App (with invite code):** `https://ixhtiaq.github.io/pim-introduction-newsletter/?code=pain2027`
- **Private Submissions Archive:** `https://github.com/Ixhtiaq/pim-newsletter-submissions`
- **Cloudflare Worker Relay:** `https://pim-newsletter.ixhtiaq8.workers.dev`

## Files

- `index.html` — Single-file GitHub Pages studio app (VUB Sky & Peach design, New PAIN Member / Research Visitor / Current Member templates, live auto-fit, drag-to-crop photo framing, PNG & JSON export, auto-draft saving).
- `relay/worker.js` — Hardened Cloudflare Worker relay that keeps your GitHub token hidden and writes only to `drafts/` and `submissions/` in `Ixhtiaq/pim-newsletter-submissions`.

## Final One-Time Security Step (Adding `GITHUB_TOKEN`)

1. Open GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Name: `pim-card-relay`, Repository access: **Only select repositories → `pim-newsletter-submissions`**.
3. Repository permissions: **Contents → Read and write** (leave everything else No access), then **Generate token**.
4. Open Cloudflare Dashboard → **Workers & Pages → `pim-newsletter` → Settings → Variables and Secrets → Add → Secret**:
   - Name: `GITHUB_TOKEN`
   - Value: paste your fine-grained token → **Save & Deploy**.

Once `GITHUB_TOKEN` is added, clicking **Send to team** saves `card.png`, `photo.jpg`, and `answers.json` directly into `submissions/YYYY-MM/<name>-<id>/` inside your private `pim-newsletter-submissions` repository.
