# LoduKing

Online multiplayer Ludo built with React, TypeScript, Tailwind CSS, and pure WebSockets on Cloudflare Workers + Durable Objects (Hibernation API).

## Features
- **Single-Worker WebSockets (Hibernation API)**: One SQLite-backed `LudoRoom` Durable Object per room code (`?room=XXXXXX`) — instant joins, zero NAT/STUN issues, zero host-migration freezes, edge-handled `ping`/`pong` heartbeats (`setWebSocketAutoResponse`), and static assets served directly from Cloudflare's edge (`run_worker_first: ["/api/*"]`).
- **2, 4, 6 & 8 Player Boards**: Classic 1v1 / 4P Cross, 6P Hexagon Star, and 8P Octagon Mega boards with exact mathematical geometry, a dark neon palette, individually visible stacked pawns, and automatic square framing via `ResizeObserver`.
- **1-Link Join & Spectating**: Share `?room=XXXXXX` to join directly with a name and emoji avatar. When seats fill or a match has already started, newcomers automatically enter as spectators.
- **Movement and dice** — Pawns follow a continuous path through each square. The center die rolls for 500 ms with two softer bounces. Landing sounds and move hints follow the animation, and reduced motion skips the travel.
- **Dice rules** — New rooms start with Balanced dice. The host can select Classic in the lobby. Players can open the Fair Play Log for the full rules and roll history.
- **Auto-play** — A single legal pawn moves 120 ms after the die lands. For equivalent pawns, players have 700 ms to tap a stacked pawn or 1.1 seconds to choose a base pawn. Distinct moves stay manual. The host enforces the two-miss kick rule.
- **Disconnect & Leave Recovery**: Explicit `LEAVE_ROOM`, `pagehide` soft disconnect (reconnectable), instant `HOST_HANDOFF`, stale-peer detection, and auto-removal after 3 missed turns while offline.
- **Live Side Chat & Stepped Podium Ladder**: Docked side chat history on wide desktop (`xl+`) and slide-up drawer with unread badge on mobile/tablet. Match completion shows a stepped Top-3 podium (`{winner} is the LoduKing!`) and full ranked ladder beneath.

## Dice and roll history

Classic gives each face a 1 in 6 chance on every roll. Balanced starts with those odds and applies the same two rules to each player.

- Five consecutive unsuccessful rolls with all unfinished pieces in base guarantee a six on the next roll. This includes waiting after a capture.
- If an opponent lands on or passes your starting square while you have a piece in base, your next roll has a 1 in 3 chance of a six. Each other face has a 2 in 15 chance. Multiple crossings do not stack. A guaranteed six takes precedence.

The host determines the rule before drawing the roll. The Fair Play Log shows full-match face counts and retains the latest 80 records. Verification checks the host seed against its recorded SHA-256 commitment and replays the roll with the player nonce, seat, sequence and recorded rule. It does not reconstruct earlier board positions to audit bonus eligibility. A rematch starts with fresh counts and bonuses.

## Local Development
```bash
npm install
npm run cf:dev
```
This builds the SPA + Worker and serves both on `http://127.0.0.1:8787` with a local Durable Object.

## Multiplayer checks

Run `npm test` with Node.js 22.18+ or 24+ for the animation, rules, layout and synchronization tests. The tests simulate complete matches on all four board sizes and check interrupted moves, capture returns, delayed inputs, skipped updates, capped histories and host changes.

The Durable Object sends full positions on each change with only the new chat, event and roll records during play. Joining, reconnecting, or missing an update triggers a full snapshot.

For an end-to-end check, open two tabs on `http://127.0.0.1:8787` and join the same room. Check both boards after bonus rolls, captures, tab switches, refreshes and player exits.

## Build & Deploy (Cloudflare Workers)
```bash
npm run cf:check
npx wrangler login   # once
npm run cf:deploy
```
Deploy the static `dist/` folder to **GitHub Pages**, **Cloudflare Pages**, **Vercel**, or **Netlify** (`vite.config.ts` uses `base: './'`).
