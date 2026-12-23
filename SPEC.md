# Dave's Flow Chat — Specification

**Version:** 1.1 (Phase 1 + Phase 2 built; Phase 3 next)
**Date:** 2026-12-22
**Owner:** David Aydin

A modern real-time messaging app — messaging first, with "Flow," an AI assistant
inside the chats. Successor to the archived `whatsapp-clone` repo (2023),
rebuilt from scratch under David's own brand. Sibling project to
Dave's Anime Tracker.

**Hard constraint: $0.** Every service used must have a genuinely free tier
sufficient for a portfolio/demo app. No paid plans, no credit card required
where avoidable.

---

## 1. Decisions (locked)

| Area | Decision |
|---|---|
| Product name | **Dave's Flow Chat**; AI assistant named **Flow** |
| Repo | New public repo `flow-chat` ("Dave's" branding lives in the app). Old `whatsapp-clone` archived by David personally; Muse does not touch it. |
| Frontend hosting | **GitHub Pages** (static build, `404.html` SPA fallback) |
| Backend hosting | **Railway** free tier ($5/mo usage included, sleeps when idle) |
| Frontend stack | React 19 + Vite + TypeScript, Tailwind CSS + DaisyUI, React Router, TanStack Query, Zustand |
| Backend stack | Node.js + Express 5 + TypeScript, Socket.IO |
| Database | MongoDB Atlas free tier (M0, 512 MB) via Mongoose |
| Auth | Firebase Auth (Google + email/password), verified server-side with Firebase Admin SDK |
| Media | Cloudinary free tier (images, voice notes, avatars) |
| AI | Google Gemini free tier (Groq free tier as fallback) |
| Push | Web Push API + VAPID keys (Phase 2) |
| Secrets | Environment variables only. Nothing secret in code or git history. `.env` gitignored, `.env.example` committed. |

---

## 2. Architecture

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
│  Firebase Auth   │                              │  MongoDB Atlas   │  │  Cloudinary /    │
│  (Google, email) │                              │  (M0 free)       │  │  Gemini API      │
└──────────────────┘                              └──────────────────┘  └──────────────────┘
```

- The SPA authenticates with Firebase, receives an ID token, and sends it as
  `Authorization: Bearer <token>` on REST calls and in the Socket.IO handshake.
- The API verifies every token with Firebase Admin. **The server never trusts
  a client-supplied user identity** (the clone's main security flaw).
- Socket.IO rooms: one room per conversation (`conv:<id>`), one per user
  (`user:<uid>`) for presence/unread fan-out.
- REST is for CRUD/history; Socket.IO is for live events. Sending a message
  goes over the socket with an ack; history loads over REST with cursor
  pagination.

---

## 3. Data model (MongoDB)

### User
```ts
{
  _id: ObjectId,
  firebaseUid: string (unique, indexed),
  displayName: string,
  email: string,
  avatarUrl?: string,
  about?: string,
  lastSeenAt: Date,
  createdAt, updatedAt
}
```

### Conversation
```ts
{
  _id: ObjectId,
  type: 'direct' | 'group',
  name?: string,              // groups only
  avatarUrl?: string,         // groups only
  participantIds: ObjectId[] (indexed),
  createdBy: ObjectId,
  lastMessage?: { messageId, senderId, preview, sentAt },
  createdAt, updatedAt
}
```
Direct conversations are unique per participant pair (enforced in service layer).

### Message
```ts
{
  _id: ObjectId,
  conversationId: ObjectId (indexed, with sentAt for pagination),
  senderId: ObjectId,
  type: 'text' | 'image' | 'voice' | 'file' | 'system',
  body?: string,              // text
  mediaUrl?: string,          // image/voice/file (Cloudinary)
  mediaMeta?: { width?, height?, durationSec?, sizeBytes?, mimeType? },
  replyToId?: ObjectId,
  reactions: [{ userId, emoji }],
  readBy: [{ userId, readAt }],
  editedAt?: Date,
  deletedAt?: Date,           // soft delete -> "This message was deleted"
  sentAt: Date
}
```

### PushSubscription (Phase 2)
```ts
{ userId, endpoint, keys: { p256dh, auth }, createdAt }
```

---

## 4. API surface (REST, all under `/api`, all auth-verified)

| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/sync` | Upsert User from verified Firebase token; returns profile |
| GET | `/users/search?q=` | Find users by name/email to start chats |
| GET | `/users/me` / PATCH `/users/me` | Own profile read/update |
| GET | `/conversations` | My conversations, sorted by last activity, with unread counts |
| POST | `/conversations` | Create direct (idempotent) or group conversation |
| GET | `/conversations/:id/messages?cursor=&limit=` | Paginated history (newest first) |
| POST | `/conversations/:id/read` | Mark read up to a message |
| POST | `/uploads/sign` | Signed Cloudinary upload params (Phase 1 images) |
| GET | `/health` | Uptime/cold-start check |

Validation: Zod schemas on every input. Helmet headers, CORS locked to the
GitHub Pages origin, rate limiting on auth-adjacent and write routes.

## 5. Socket.IO events

Client → server:
- `message:send { conversationId, clientTempId, type, body?, mediaUrl?, replyToId? }` → ack with saved message
- `typing:start` / `typing:stop { conversationId }`
- `message:read { conversationId, messageId }`
- `message:react { messageId, emoji }`
- `message:edit { messageId, body }` / `message:delete { messageId }`

Server → client:
- `message:new` (to conversation room)
- `message:updated` (edit/delete/reaction/read-receipt changes)
- `typing` (who, in which conversation)
- `presence` (user online/offline + lastSeenAt)
- `conversation:updated` (last message / unread bump for list view)

Presence: socket connect/disconnect updates an in-memory registry +
`lastSeenAt` in DB. Single Railway instance, so no Redis adapter needed;
noted as the scaling path if it ever outgrows free tier.

---

## 6. Features by phase

### Phase 1 — MVP (build first)
- Google + email sign-in, profile (name, avatar, about)
- User search, start 1:1 chats, create group chats
- Real-time messaging with optimistic send + delivery states
- Typing indicators, online/last-seen presence
- Read receipts (sent / delivered / read ticks)
- Unread counts and conversation list sorted by activity
- Reactions, reply/quote
- Image sharing (Cloudinary)
- Dark/light themes (DaisyUI), responsive mobile layout
- Deployed: GitHub Pages frontend + Railway backend, live demo link
- README with screenshots, architecture diagram, free-tier notes

### Phase 2 — Polish ✅ (built 2026-12-22, v1.1.0)
- Voice notes (record, waveform-ish playback, duration)
- Message search within a conversation
- Edit/delete messages, pinned + starred messages
- Link previews, emoji picker, GIFs (Tenor free API)
- Installable PWA + Web Push notifications
- Group management (rename, avatar, add/remove members, leave)

### Phase 3 — Flow AI assistant ✅ (built 2026-12-23, v1.3.0; needs GEMINI_API_KEY to activate)
- **Summarize:** catch-up summary of unread messages in a conversation
- **Smart replies:** 3 suggested replies in context, tap to send/edit
- **Translate:** inline message translation toggle
- **Ask Flow:** @Flow in a group, or a dedicated Flow chat, for questions
- **Action items:** extract plans/to-dos mentioned in a thread
- All via Gemini free tier with graceful rate-limit handling (queue + friendly
  "Flow is resting" state). AI calls go through the backend so the API key
  never ships to the client. Message content sent to the AI only on explicit
  user action (button press), never automatically — stated in the UI.

---

## 7. Repo structure

```
daves-flow-chat/
├── client/                  # React 19 + Vite + TS
│   ├── src/
│   │   ├── components/      # ChatList, ChatWindow, MessageBubble, Composer...
│   │   ├── pages/           # Login, Chat, Settings
│   │   ├── lib/             # api client, socket client, firebase
│   │   ├── stores/          # Zustand stores
│   │   └── types/           # shared types (mirrored from server)
│   └── public/404.html      # SPA fallback for GitHub Pages
├── server/                  # Express 5 + Socket.IO + TS
│   ├── src/
│   │   ├── routes/          # auth, users, conversations, uploads
│   │   ├── sockets/         # connection, presence, message handlers
│   │   ├── models/          # Mongoose models
│   │   ├── middleware/      # auth verify, validation, rate limit
│   │   └── services/        # business logic
│   └── .env.example
├── .github/workflows/       # CI: typecheck + build both packages; deploy client to Pages
└── README.md
```

## 8. Deployment

- **Client:** GitHub Actions builds `client/` and publishes to GitHub Pages.
  Vite `base` set to `/flow-chat/`. API URL via build-time
  `VITE_API_URL` repo variable.
- **Server:** Railway deploys `server/` from the repo. Env vars set in
  Railway dashboard: `MONGODB_URI`, `FIREBASE_*` service account fields,
  `CLOUDINARY_*`, `GEMINI_API_KEY`, `CLIENT_ORIGIN`.
- **Cold starts:** Railway free tier sleeps when idle; first request after a
  break takes a few seconds. The client shows a "waking up the server" state
  instead of hanging silently. Noted in README as a free-tier constraint.

## 9. Security checklist (lessons from the clone)

- [ ] No secrets in code or history; env vars only; `.env` gitignored
- [ ] Server verifies Firebase ID tokens on REST **and** socket handshake
- [ ] Authorization checks: only participants can read/post in a conversation
- [ ] Zod validation on all inputs; message length/media size caps
- [ ] CORS locked to the Pages origin; Helmet; rate limits
- [ ] Signed Cloudinary uploads (no unsigned preset abuse)
- [ ] AI API key server-side only

## 10. Testing & quality

- Vitest unit tests for services (conversation uniqueness, unread counts,
  read-receipt logic) and key components
- TypeScript strict mode both packages
- GitHub Actions CI on every push: typecheck, test, build
- Manual smoke checklist in README (two-account chat test)

## 11. Free-tier budget

| Service | Free allowance | Expected use |
|---|---|---|
| GitHub Pages | Static hosting | Frontend |
| Railway | $5/mo usage | Small Node API + sockets, sleeps idle |
| MongoDB Atlas M0 | 512 MB | Thousands of messages, fine |
| Firebase Auth | 50k MAU | Demo scale |
| Cloudinary | 25 credits/mo | Images/voice for demo |
| Gemini API | Free tier rate limits | Phase 3, on-demand only |

Total: **$0/month.**
