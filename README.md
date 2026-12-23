# 💬 Dave's Flow Chat

A modern real-time messaging app — messaging first, with **Flow**, an AI
assistant inside the chats.

**Running cost: $0/month.** Every service runs on a genuinely free tier.

> Full design doc: [SPEC.md](./SPEC.md)

## Features (Phase 1)

- Google + email/password sign-in (Firebase Auth), profiles with avatar + about
- 1:1 and group conversations, user search by name/email
- Real-time messaging over Socket.IO with optimistic send + delivery states
- Typing indicators, online / last-seen presence
- Read receipts (sent ✓ / delivered ✓✓ / read ✓✓ in blue), unread counts
- Message reactions, reply/quote, edit + delete
- Image sharing via signed Cloudinary uploads
- Dark/light themes, responsive mobile layout
- Cursor-paginated history, conversation list sorted by activity

## Features (Phase 2)

- 🎤 Voice notes — record in the browser, waveform playback with seek
  (needs Cloudinary; without it you get a clear "not configured" error)
- 🔍 Message search within a conversation, highlighted matches, jump to message
- 📌 Pinned messages (conversation-wide, pinned banner + list) and
  ⭐ starred messages (private to you, starred list from the chat list)
- 🔗 Link previews — server-side Open Graph cards with SSRF protections
- 😀 Emoji picker and GIF picker (Tenor free API, server-proxied;
  the GIF button hides itself when `TENOR_API_KEY` is unset)
- 📲 Installable PWA — manifest, icons, offline app shell, install prompt
- 🔔 Web Push notifications for offline recipients (VAPID; toggle in your
  profile; gracefully off when keys are unset)
- 👥 Group management — rename, group photo, add/remove members
  (admin-only removal), leave group, system messages for every change

## UI refresh (v1.2.0)

Soft modern messenger redesign, presentation only — no behavior changes:
custom light/dark DaisyUI themes (indigo→violet gradient, warm-neutral
light surfaces, deep blue-tinted dark), grouped message bubbles with
gradient own-messages and date pills, frosted-glass headers, floating
pill composer, rounded modals/pickers, gradient-mesh login, typing
bubble, and thin themed scrollbars. The dark/light toggle and PWA
setup work exactly as before.

## Features (Phase 3) — Flow AI assistant ✨

Flow lives inside your chats, powered by Google Gemini's free tier
(server-proxied; the API key never ships to the client):

- 📝 **Catch-up summaries** — tap ✨ in a chat header → "Summarize what I
  missed" for a digest of unread/recent messages
- ✅ **Action items** — extract plans and to-dos (with owners) from a thread
- 💬 **Smart replies** — tap "✨ Suggest replies" above the composer for 3
  tappable suggestions (tap to send, ✎ to edit first)
- 🌐 **Inline translation** — Translate in any message's action menu, shown
  under the bubble with the detected source language
- 🙋 **Ask Flow** — type `@Flow` in any chat (or use the panel's Ask tab);
  Flow answers in-conversation with its own sparkle avatar

**Privacy rule:** message content is sent to the AI **only on explicit
user action** — a Flow button press or an @Flow mention. Never
automatically, never in the background. Smart replies don't fetch until
you tap. If the free tier rate-limits, Flow replies with a friendly
"Flow is resting 😴" instead of erroring.

**Optional, like Tenor/VAPID/Cloudinary:** without `GEMINI_API_KEY` all
Flow UI hides itself and everything else works fully. To enable it, see
"Accounts you need" below.

## Architecture

```
┌────────────────────────────┐        HTTPS (REST)        ┌──────────────────────────────┐
│  GitHub Pages              │ ─────────────────────────► │  Railway                     │
│  React 19 SPA (Vite build) │                            │  Express 5 API (TypeScript)  │
│  TanStack Query + Zustand  │ ◄───────────────────────── │  Socket.IO server            │
└────────────────────────────┘        WSS (Socket.IO)     └──────┬───────────┬───────────┘
        │                                                        │           │
        │ Firebase Auth (client SDK)                             │           │
        ▼                                                        ▼           ▼
┌──────────────────┐                              ┌──────────────────┐  ┌──────────────────┐
│  Firebase Auth   │                              │  MongoDB Atlas   │  │  Cloudinary      │
│  (Google, email) │                              │  (M0 free)       │  │  (signed uploads)│
└──────────────────┘                              └──────────────────┘  └──────────────────┘
```

- The SPA signs in with Firebase and sends the ID token as a Bearer token on
  REST calls and in the Socket.IO handshake. **The server verifies every
  token with Firebase Admin and never trusts a client-supplied identity.**
- REST handles CRUD + paginated history; Socket.IO handles live events
  (messages, typing, presence, receipts) with per-conversation rooms.
- Zod validation on every input, Helmet, CORS locked to the client origin,
  rate limiting, and participant authorization checks on every conversation
  access. Secrets live in environment variables only.

| Layer               | Tech                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------- |
| Frontend            | React 19, Vite, TypeScript, Tailwind CSS + DaisyUI, React Router, TanStack Query, Zustand |
| Backend             | Node.js, Express 5, TypeScript, Socket.IO, Mongoose, Zod                                  |
| Data / Auth / Media | MongoDB Atlas (free M0), Firebase Auth + Admin, Cloudinary (free)                         |
| Hosting             | GitHub Pages (client) + Railway free tier (API)                                           |
| CI                  | GitHub Actions — typecheck, test, build; Pages deploy on push                             |

## Free-tier notes (deliberate constraints)

| Service          | Free allowance    | Notes                                                                                |
| ---------------- | ----------------- | ------------------------------------------------------------------------------------ |
| GitHub Pages     | Static hosting    | SPA fallback via `404.html`                                                          |
| Railway          | $5/mo usage       | API sleeps when idle; the client shows a "waking up the server" banner on cold start |
| MongoDB Atlas M0 | 512 MB            | Plenty for demo-scale messaging                                                      |
| Firebase Auth    | 50k MAU           | Google + email providers                                                             |
| Cloudinary       | 25 credits/mo     | Images/voice/avatars. **Optional** — see below                                       |
| Tenor            | Free API key      | GIF search; optional, button hides when unset                                        |
| Web Push         | Free (VAPID)      | Browser push; optional, toggle explains when unset                                   |
| Gemini           | Free tier (Flash) | Flow AI; optional, UI hides when key unset; rate-limit = "Flow is resting"           |

## Local development

Prerequisites: Node 20+, plus free accounts for Firebase, MongoDB Atlas, and
Cloudinary (see "Accounts you need" below).

```bash
# 1. Server
cd server
cp .env.example .env        # fill in your values
npm install
npm run dev                 # http://localhost:4000

# 2. Client (second terminal)
cd client
cp .env.example .env.local  # fill in your Firebase web config
npm install
npm run dev                 # http://localhost:5173
```

Tests + checks:

```bash
cd server && npm test && npm run typecheck && npm run build
cd client && npm run typecheck && npm run build
```

## Accounts you need (all free)

1. **Firebase project** — enable Authentication with Google + Email/Password
   providers. Register a Web app for the client config
   (`VITE_FIREBASE_*`), and generate a service-account key
   (Project settings → Service accounts) for the server (`FIREBASE_*`).
   Add your GitHub Pages domain under Authentication → Settings →
   Authorized domains.
2. **MongoDB Atlas** — free M0 cluster; create a database user and allow
   network access (`0.0.0.0/0` for Railway), then use the driver connection
   string as `MONGODB_URI`.
3. **Cloudinary** _(optional)_ — free account; copy cloud name, API key, and
   API secret into the server env (`CLOUDINARY_*`). The secret never reaches
   the client; uploads are signed server-side. **If you skip this**, photo,
   voice-note, and group-photo uploads show a clear "media uploads are not
   configured" error and everything else in the app works fully.
4. **Railway** — deploy the `server/` folder from this repo and set the
   server env vars in the dashboard, including
   `CLIENT_ORIGIN=https://daydin14.github.io`.
5. **Tenor** _(optional, Phase 2)_ — free API key from
   [developers.google.com/tenor](https://developers.google.com/tenor); set
   `TENOR_API_KEY` on the server. Unset = no GIF button, no errors.
6. **Web Push** _(optional, Phase 2)_ — generate a VAPID key pair once:
   `npx web-push generate-vapid-keys`, then set `VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (a `mailto:` or `https:` contact
   URI) on the server. Unset = notifications toggle shows "not configured".
   Note: push needs the installed PWA / a secure origin, and iOS requires
   the app to be added to the Home Screen first.
7. **Gemini** _(optional, Phase 3 — Flow AI)_ — create a free API key at
   [Google AI Studio](https://aistudio.google.com/apikey) (no card
   required): sign in → "Create API key" → copy it. Set `GEMINI_API_KEY`
   on the server (Railway variables). Optionally set `GEMINI_MODEL` to
   pin a model (default `gemini-2.5-flash`). Unset = no Flow UI, no
   errors; @Flow mentions get a friendly "not set up yet" reply.
8. **GitHub** — enable Pages (Settings → Pages → Source: GitHub Actions) and
   set the client build variables (`VITE_API_URL` = your Railway URL, plus
   the `VITE_FIREBASE_*` values) under Settings → Secrets and variables →
   Actions → Variables. Pushing to `main` deploys the client automatically.

## Manual smoke checklist (two accounts)

Use two browsers (or one normal + one private window) signed in as two
different users, A and B.

- [ ] A signs in with Google; B signs up with email/password
- [ ] A searches B by name/email and starts a direct chat
- [ ] A sends a message — appears instantly for A (optimistic), then ✓
- [ ] B sees the message live with an unread badge; opening the chat clears it
- [ ] A's ticks go ✓✓ when B is online, blue ✓✓ when B reads it
- [ ] Typing in one window shows "typing…" in the other
- [ ] Presence: closing B's tab shows A "last seen …"; reopening shows "online"
- [ ] Reactions, reply/quote, edit, and delete all update live on both sides
- [ ] A sends a photo; B sees it inline
- [ ] Create a group with A + B (+ a third account if handy); messages, typing,
      and read receipts behave (blue ticks only once _everyone_ has read)
- [ ] Dark mode toggle persists across reloads
- [ ] Mobile width: chat list and conversation swap with a working back button
- [ ] Sign out and back in — history and unread counts are intact
- [ ] Phase 3 (needs `GEMINI_API_KEY`): ✨ panel summarizes unread, extracts
      action items, answers a question; smart-reply chips send/edit;
      Translate shows under a bubble; `@Flow …` gets an in-chat reply

## Project layout

```
client/    React 19 + Vite + TypeScript SPA (GitHub Pages)
server/    Express 5 + Socket.IO + TypeScript API (Railway)
.github/   CI + Pages deploy workflows
SPEC.md    Full specification and phase plan
```

## License

MIT — see the repository. Built for learning and portfolio purposes; not
affiliated with WhatsApp or Meta.
