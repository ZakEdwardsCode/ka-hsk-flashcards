<h1 align="center">Kǎ</h1>

<p align="center"><a href="https://ka-hsk-flashcards-4jntww.freebuff.site"><img src="docs/images/banner.webp" alt="Kǎ flashcards on a phone" width="100%"></a></p>

<p align="center"><b>Learn Mandarin one card at a time. 5,400 words, a real voice and no clutter.</b></p>

<p align="center"><a href="https://ka-hsk-flashcards-4jntww.freebuff.site">▶ Open the app</a> &nbsp;·&nbsp; works on any phone or computer</p>

<table>
<tr>
<td width="33%" align="center"><img src="docs/images/card.webp" alt="See it"><br><b>See it</b><br>The character and its pinyin.</td>
<td width="33%" align="center"><img src="docs/images/meaning.webp" alt="Hear it"><br><b>Hear it</b><br>Tap for the voice, the meaning and an example.</td>
<td width="33%" align="center"><img src="docs/images/bank.webp" alt="Keep it"><br><b>Keep it</b><br>Words you have met live in your bank.</td>
</tr>
</table>

Swipe right if you remembered, left if you forgot. Forgotten words come back in the same session. Remembered ones return after 1, 3, 7, 16, 35, 75 and then 150 days, so you spend your time on the words you find hard.

## What is in the app

- **All 5,400 official words through HSK 6** — hanzi, pinyin, English meaning and an example
  sentence, in official list order. New learners start at word 1 and work all the way through.
- **A real Mandarin voice** — every word has a natural `zh-CN-XiaoxiaoNeural` voice clip. Tap a card
  to hear it and reveal the meaning. No runtime voice API key is needed: audio is pre-generated
  into 38 small MP3 chunks (about 31 MB total). On iPhone, the app claims a playback audio session
  so clips play even when the ring/silent switch is on, and unlocks audio on the first tap.
- **Swipe to remember** — tap to flip and listen. Swipe right for **Remembered** (green), swipe
  left for **Forgot it** (red). Each choice has its own motion, color and spark burst; buttons and
  keyboard arrows do the same thing. Haptics fire on Android browsers that support vibration.
- **A dynamic word bank** — words move through **Learning → Remembered → Mastered**. One correct
  answer turns a word standard green. Three correct answers in a row unlock Mastered, but mastered
  words still come back for spaced checks. Miss one and it drops back to Learning and returns soon.
- **Smart retests** — a forgotten card comes back later in the same session (at least two other
  cards later), then again in about 10 minutes if it is still not secure. Remembered cards return
  after 1, 3, 7, 16, 35, 75 and 150 days as the streak grows.
- **Daily streak, no XP** — answer 10 cards to complete your daily ten. A small celebration marks
  the moment; the streak grows when you finish your ten on consecutive days.
- **Three tabs** — **Today** (the card deck), **Bank** (search, filter and inspect every word you
  have met, with a per-word mastery sheet), **You** (streak, stats, seven-day chart, HSK journey,
  settings, account and data credit).
- **Installable home-screen app** — manifest, maskable icons, an Apple touch icon, standalone
  display and a service worker that keeps the shell and already-heard audio available offline. The
  **Install** pill on Today opens a short guide: on iPhone, open the site in Safari, tap Share →
  Add to Home Screen, then Add. On Android/Chrome, tap **Install app**. The installed app opens
  full screen with the Kǎ icon. On iPhone it keeps its own card progress, separate from Safari, so
  install first and keep learning inside the app.
- **Automatic cloud backup** — every guest device gets a recovery code in **You → Cloud
  backup**. Answers upload in the background to the site's D1 database, and **Restore progress**
  brings everything back on a new icon or phone. No sign-in or extra keys needed.
- **Local-first accounts** — you can play immediately as a guest (saved in `localStorage`). When
  Clerk keys are configured, sign in with Google or Apple to sync your whole bank, streak and stats
  across devices. Without keys the You tab simply shows that progress is saved on this device.

## Quick start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. No environment variables are needed for local play — progress is
saved on the device.

```bash
npm run typecheck          # strict TypeScript
npm test                   # 65 progress, spaced-repetition and backup-code tests
npx vitest run --config scripts/audio/vitest.audio.config.mts   # 15 audio engine tests
npm run build && npm start # production build
```

## Turn on Google + Apple sign-in and cloud save

Both are optional. Without keys the app runs in local guest mode and the You tab shows a quiet
“Saved automatically” card instead of sign-in buttons.

### 1. Clerk — Google and Apple sign-in

1. Create an application at [dashboard.clerk.com](https://dashboard.clerk.com).
2. Copy **Publishable key** and **Secret key** from **API keys**.
3. Open **SSO connections** → **Add connection** → **For all users**, and add **Google** and
   **Apple**. Clerk development instances use preconfigured shared OAuth credentials, so this is
   enough to test. A production instance needs your own Google OAuth client and Apple Services ID
   + key; follow Clerk's guides for
   [Google](https://clerk.com/docs/authentication/social-connection-with-google) and
   [Apple](https://clerk.com/docs/authentication/social-connection-with-apple).
4. In Clerk's **Paths** / redirect settings, the app uses `/` as the redirect URL and
   `/sso-callback` as the OAuth callback route (Clerk's default).

### 2. Neon — cloud save

Create a free Postgres database at [neon.tech](https://console.neon.tech) (or add the
**Neon** integration from the Vercel Marketplace, which injects `DATABASE_URL` automatically) and
copy the pooled connection string.

The app creates its own table on the first sync — no migration command is needed:

```sql
CREATE TABLE IF NOT EXISTS ka_progress (
  user_id text PRIMARY KEY,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
```

### 3. Environment variables

Add these to `.env.local` (development) and to your Vercel project (production):

| Variable | Where to find it |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk → API keys → Publishable key |
| `CLERK_SECRET_KEY` | Clerk → API keys → Secret key |
| `DATABASE_URL` | Neon → Connect → pooled connection string |

Restart the dev server. The **You** tab buttons now launch Clerk's Google/Apple flow and your
progress syncs to Neon through `GET/POST /api/progress` (protected by Clerk). Local caches are kept
per account so signing out returns to guest progress and accounts never leak into each other.

## Deploy to Vercel

1. Import this GitHub repository at [vercel.com/new](https://vercel.com/new).
2. Keep the defaults (`npm install` / `npm run build`). No special build settings are required.
3. Optional: add the three environment variables above in **Settings → Environment Variables**.
4. Deploy. Audio files are served with immutable cache headers, and the service worker handles
   offline revisits.

For real Google/Apple sign-in on a production domain, add that domain to Clerk and use production
OAuth credentials for both providers.

## Data & voice credits

- **Vocabulary:** HSK 3.0 word data: *hsk3-vocabulary* by Yujay
  ([hanzidrill.com/open-data](https://hanzidrill.com/open-data)), **CC BY 4.0**, data version
  2026.11.7. The underlying word list, pinyin and levels come from 《中文水平考试 HSK 考试大纲》
  published by the Center for Language Education and Cooperation (CLEC), 2025, in force from July
  2026. English definitions, examples, topic tags and derived fields belong to that dataset.
- **Audio:** generated with Microsoft Edge neural TTS voice `zh-CN-XiaoxiaoNeural` at rate `-4%`.
  Polyphonic characters, wrong citation-tone readings and neutral-tone particles or words use the
  checked-in pronunciation map (`scripts/audio/pronunciation-map.json`): verified homophone swaps
  plus carrier phrases cut with calibrated `WordBoundary` timings, so each word is read with the
  right sounds and tones.
  The generation scripts live in `scripts/audio/`. Edge TTS is an unofficial client for Microsoft's
  online voice service; for a commercial launch, regenerate the clips with a licensed Azure Speech
  voice using the same scripts (the clip cache makes this a drop-in change).
- **HSK** is a trademark of its owner. This project is not affiliated with CLEC or Chinese Testing
  International.

Full attribution is also shown in the app under **You → footer**.

## How it is built

- **Next.js 16** (App Router, Turbopack), **React 19**, **TypeScript**, CSS Modules with design
  tokens in `src/app/globals.css`.
- **Motion** (`motion/react`) for the 3D flip, swipe physics, sheets and celebration.
- **No chart or UI kit** — the interface, icons' compositions and charts are hand-built.
- **Clerk 7** for optional OAuth (`src/proxy.ts`, `src/app/sso-callback`, `src/components/providers`).
- **Cloudflare D1** for automatic guest backup (`src/app/api/backup/route.ts`, binding `DB`,
table `ka_backups`), and **Neon serverless Postgres** for optional signed-in sync
(`src/app/api/progress/route.ts`).
- **Web Audio** for gapless slices from chunked MP3 sprites, with `speechSynthesis` fallback and
  the iOS Audio Session API (`navigator.audioSession.type = "playback"`).
- **Install guide** (`useInstall`, `InstallGuide`) for the home-screen flow on iOS and Chromium.
- **Vitest** for progress rules and audio-engine smoke tests.

```
src/
  app/                  layout, page, globals.css, /api/backup, /api/progress, /sso-callback
  components/
    home/               Today tab: deck, 3D flashcard, level sheet, celebration
    bank/               Bank tab: search, filters, rows, word detail sheet
    profile/            You tab: account card, backup card, streak, stats, chart, journey, settings
    providers/          local-first store + optional Clerk bridge + cloud sync
    AppShell.tsx        app frame, desktop editorial panel, three-tab dock
    Sheet.tsx           shared bottom sheet (portalled inside the app frame)
    Brand.tsx, CardMotif.tsx
  data/                 hsk-words.json (5,400 words), audio-map.json (chunk timings)
  lib/                  progress.ts, backup.ts, vocab.ts, audio.ts, haptics.ts, useInstall.ts, theme.ts, storage.ts
  scripts/
    data/fetch_vocab.py rebuild the trimmed word bank from the CC BY source
    audio/              generate clips, build chunked sprites, validate audio
    pwa/                generate icons
```

### Spaced retest rules

- `Remembered`: +1 correct, streak +1, mastery becomes **Remembered** at streak 1–2 and
  **Mastered** at streak 3+. Next check in 1, 3, 7, 16, 35, 75, 150 days for streak 1..7+.
- `Forgot it`: +1 wrong, streak resets to 0, mastery drops to **Learning**, next check in about
  10 minutes; it also comes back later in the current session.
- A word enters the bank on its first answer. Every answer is logged in the local-day record used
  for the daily goal, streak and seven-day chart.
- Daily goal: **10 cards**. The streak increments only the first time today's goal is reached; it
  counts while the last goal day is today or yesterday.

## Regenerating the word bank and audio

Large generated assets are committed so the app runs offline and deploys without a build-time voice
service. The GitHub Actions workflow `.github/workflows/prepare-assets.yml` regenerates them
automatically when the fetch/audio scripts change, and commits them back to `main`.

Locally:

```bash
python3 scripts/data/fetch_vocab.py
python3 -m venv /tmp/ttsenv
/tmp/ttsenv/bin/pip install edge-tts==7.4.2 imageio-ffmpeg numpy pypinyin
bash scripts/audio/build_all.sh          # resumable; clips cached by word id
/tmp/ttsenv/bin/python scripts/audio/validate_audio.py
```

Audio chunk limits are ≤ 150 clips and ≤ 120 seconds per MP3, which keeps the largest decoded
buffer around 11.5 MB on a phone.

## Notes

- Haptics use the Vibration API (Android Chrome and other supporting browsers). iPhones do not
expose vibration to web apps, even when installed to the Home Screen, so haptics are silent there;
  the color halo, stamps, sparks and sound still react on every swipe.
- When Clerk/Neon keys are absent, sign-in is hidden instead of faking an account; everything else
  works and saves locally. The installed iPhone app has its own storage, separate from Safari, so
  each has its own backup code — use **Restore progress** with the code from your main device to
  bring progress into the other one (the backup updates after each answer).
- The voice clips cover headwords. Example sentences are on the card for reading; the speaker
  button repeats the word.

## Hosting and updates

**https://ka-hsk-flashcards-4jntww.freebuff.site** — the permanent address for the app and for the
installed iPhone home-screen icon. Publish every update to this same address (Freebuff Sites,
production environment). Never share temporary preview links or unclaimed Vercel test deployments
as the app link: they expire, and an icon added from one stops working when it does. An installed
home-screen icon is tied to the address it was installed from, so moving an icon means removing it
and adding it again from the new address.

### Automatic cloud backup

Progress is backed up to the cloud automatically while you play — no account and no keys. Each
device gets a recovery code (`KA-XXXX-XXXX-XXXX`) shown in **You → Cloud backup**. The app saves
your cards, streak and stats to the site's D1 database right after every answer (and when you
leave the app). If the home-screen icon or phone is lost, install the app from the same address
and tap **Restore progress** in the You tab, then enter your code. Keep the code somewhere safe.

Only a SHA-256 hash of the code is stored in the database (`ka_backups` table, created on first
use). The code is the only key to the backup, so anyone with the code can restore it — treat it
like a password. On other hosts without a D1 `DB` binding the API returns 503 and the app simply
keeps saving on the device, with the backup card hidden.
