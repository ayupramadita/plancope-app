# Plancope — Live Demo

Frontend for the **[Plancope](https://ayupramadita.github.io/portfolio/plancope.html)**
live demo — a lightweight development monitoring dashboard that replaces the
Excel tracker: features/developments, meeting notes with action items, and
quick sticky notes.

**Try it:**

- 🌐 Demo: `https://ayupramadita.github.io/plancope-app/`
- 👤 Demo login: `demo` / `demo123` (data is sample data — play with it freely)

## Architecture

| Layer | Runs on | Code |
|---|---|---|
| Frontend (this repo, public) | GitHub Pages | Vanilla HTML/CSS/JS — no framework, no build step |
| Backend (private repo) | Google Apps Script | Express-style API ported 1:1 to `.gs` files |
| Data | Google Drive | Plain JSON files (same shape as the git versioned `data/*.json`) |

The frontend is environment-agnostic: when served from Apps Script it talks
through `google.script.run`, when hosted here it sends envelope POSTs
(`text/plain`, CORS-friendly) to the API URL in [`config.js`](config.js).

> The personal instance runs the same codebase with real data on a separate
> Apps Script deployment. The backend code lives in a private repository.
