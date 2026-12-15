# Sweet Spot archive

Saved pages of the 2025 Sweet Spot app, published at https://sweetspot.handprotocol.org. Plain HTML, CSS and images: no scripts, no server code, no wallet connection.

- Pages: Home, Sweet Verse (rounds and projects), Dashboard, as they looked on 2026-12-15. Round dates and the contributor list are the app's own on-chain data.
- Left out: pages that showed sample data (leaderboard, admin, notifications) and forms that need a wallet (deposit, onboarding, report).
- Deploy by hand from this folder: `netlify deploy --prod --no-build --dir . --site sweetspot-archive`
- The app's source is next door in `sweetspot/app`. It builds to static files since 2026-12-15 and is kept for reference.
