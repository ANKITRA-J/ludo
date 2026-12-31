# LoduKing

Online multiplayer Ludo built with React, TypeScript, Tailwind CSS, and serverless WebRTC (`trystero`).

## Features
- **Online-Only, \$0 Server Cost**: Per-room WebRTC peer-to-peer rooms (`room-<CODE>`) via decentralized Nostr signaling relays + `BroadcastChannel` multi-tab sync — no backend server required, and separate groups of 8 players never share game state.
- **2, 4, 6 & 8 Player Boards**: Classic 1v1 / 4P Cross, 6P Hexagon Star, and 8P Octagon Mega boards with exact mathematical geometry, a dark neon palette, individually visible stacked pawns, and automatic square framing via `ResizeObserver`.
- **1-Link Join & Spectating**: Share `?room=XXXXXX` to join directly with a name and emoji avatar. When seats fill or a match has already started, newcomers automatically enter as spectators.
- **Movement and dice** — Pawns follow a continuous path through each square. The center die rolls for 500 ms with two softer bounces. Landing sounds and move hints follow the animation, and reduced motion skips the travel.
- **Provably Fair Dice**: SHA-256 commit-reveal with per-player domain separation (`seatIndex`) and unbiased rejection sampling, plus a live Fair Play Log showing roll distribution per player (`1–6`).
- **Auto-Play & Strict 2-Miss Kick Rule**: Single distinct legal moves auto-play smoothly while still allowing immediate clicks on glowing base pieces when rolling a `6`. Absent players show a live turn timer and missed-try pips; the Kick button strictly unlocks only at `2/2` missed tries (re-enforced by the host reducer).
- **Disconnect & Leave Recovery**: Explicit `LEAVE_ROOM`, `pagehide` soft disconnect (reconnectable), instant `HOST_HANDOFF`, stale-peer detection, and auto-removal after 3 missed turns while offline.
- **Live Side Chat & Stepped Podium Ladder**: Docked side chat history on wide desktop (`xl+`) and slide-up drawer with unread badge on mobile/tablet. Match completion shows a stepped Top-3 podium (`{winner} is the LoduKing!`) and full ranked ladder beneath.

## Local Development
```bash
npm install
npm run dev
```

## Multiplayer checks

Run `npm test` with Node.js 22.18+ or 24+ for the animation, rules, layout and synchronization tests. The tests simulate complete matches on all four board sizes and check interrupted moves, capture returns, delayed inputs, skipped updates, capped histories and host changes.

The host sends full positions on each change with only the new chat, event and roll records during play. Joining, reconnecting, missing an update or changing hosts triggers a full snapshot. An open older client can keep the room in full snapshot mode until everyone refreshes.

For an end-to-end check, open separate Firefox windows and join the same room. Tabs on one origin also use BroadcastChannel. To test the WebRTC path alone, use different browser profiles or separate devices. Check both boards after bonus rolls, captures, tab switches and a host exit.

## Build & Free Hosting
```bash
npm run build
```
Deploy the static `dist/` folder to **GitHub Pages**, **Cloudflare Pages**, **Vercel**, or **Netlify** (`vite.config.ts` uses `base: './'`).
