# EchoMap

**EchoMap** is an assistive, accessibility-first spatial memory web application that streams live camera and microphone input to **Gemini 4 Live** (`gemini-4-live`) and pins visual observations in real time on an open-source **Leaflet + OpenStreetMap** map.

![EchoMap unified split workspace showing live camera capture and OpenStreetMap spatial memory details](docs/echomap-preview.jpg)

Designed as a unified single-page workspace with persistent mode switching (**Split** `/`, **Capture** `/capture`, **Map** `/map`) that keeps active camera, microphone, GPS, and Gemini Live streams alive across view changes:
- **`/` (Unified Split View — Default):** Displays the **Capture Studio** and real-time **OpenStreetMap + Spatial memories** side-by-side on desktop (stacked on mobile) so newly pinned memories appear immediately on the map.
- **`/capture` (Capture Focus):** Full-height camera viewport with a status and GPS/mic toolbar above it, the Companion caption below it, and one control dock (**Start live**, **Quick pin**, **Mute**, **Retry / Refresh GPS**). A **Pinned** toast with **Show on map** appears after each save.
- **`/map` (Map Focus):** Full-screen OpenStreetMap workspace synced over WebSockets (`/ws`) with one floating **Memories** panel (search, category filters, `56×56` thumbnails) that swaps to a memory's details in place, category-icon pins, a live GPS marker with a **My location** button, and full keyboard support.

---

## Features

- **Gemini 4 Live (`gemini-4-live`, `v1beta`):**
  - Configured with `proactivity: { proactiveAudio: true, proactiveVideo: true }`, `turnCoverage: TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO`, `thinkingConfig: { thinkingLevel: LOW }`, and a `NON_BLOCKING` `pin_memory` tool declaration.
  - Proactively calls `pin_memory` when asked (*"Pin this"*, *"Save this entrance"*) or when a clear visual cue (accessible ramp, sign, landmark, medication, or spatial object) enters the frame—even if you haven't spoken.
- **Silent Visual Captioning on Quick Pin:**
  - Clicking **Quick Pin** captures the current frame and uses `gemini-2.5-flash` (when an API key is entered) to automatically generate a structured title, 1-sentence visual description, and category without requiring voice input.
- **In-App Gemini API Key & Global Settings Drawer (No `.env` Required):**
  - Click the always-visible **Settings** button in the top-right navigation bar from any view to configure your **Gemini API Key** (with Show/Hide and Clear controls, stored only in browser `localStorage` under `echomap_gemini_api_key`), **Save snapshots**, and **Simulate GPS and camera**.
- **Open-Source Map & Zero Paid Infrastructure:**
  - Uses **Leaflet** with **OpenStreetMap** tiles (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`)—no map API key required.
  - Local Node.js + Express + WebSocket (`ws`) backend persisting memories to `data/memories.json` (seeded automatically on first run).
- **WCAG 2.1 AA Accessibility & Inclusive Design:**
  - **Dark** (`charcoal-room-sage`, dealt by the taste skill) and **Light** (warm stone) themes with `Geist` + `Geist Mono` (`tabular-nums`).
  - `44×44px` touch targets on touch screens, `aria-live="polite"` status announcements, semantic landmarks, and full keyboard navigation (`Tab`, `Enter`, `Escape`) on the memories panel and settings sheet (focus is trapped in Settings and returned on close).
  - **Simulate GPS and camera** mode in **Settings** to test the full camera-to-map pipeline from any desktop without mobile HTTPS geolocation.
  - **Save snapshots** toggle lets you control whether snapshot thumbnails are attached to pins (raw video streams are never written to disk).

---

## Quick Start

### Prerequisites
- **Node.js 22+** (tested on Node `v24.11.1`)

### 1. Install Dependencies
```bash
npm install
```

### 2. Run in Development Mode
```bash
npm run dev
```
This starts:
- **Frontend (Vite):** `http://localhost:5173` (and your LAN IP for mobile testing over Wi-Fi)
- **Backend (Express + WebSocket):** `http://0.0.0.0:3001` (proxied through Vite at `/api` and `/ws`)

### 3. Open the App
1. Open **`http://localhost:5173/`** for the unified **Split** workspace (Capture + Map on one page), or switch to **`/capture`** or **`/map`** from the top bar.
2. Click **Settings** in the top-right navigation bar:
   - Paste your Gemini API key to enable **Start Live** (`gemini-4-live`) and AI visual captioning on **Quick Pin**.
   - Optionally enable **Simulate GPS and camera** if testing without hardware camera/GPS permissions.

### 4. Build, Test, and Production Run
```bash
# Run backend & WebSocket unit tests (Vitest + Supertest)
npm test

# Type-check server + client and build production bundle
npm run build

# Serve production build + API on port 3001 (set PORT env var to override)
NODE_ENV=production npm start
```
On Windows PowerShell:
```powershell
$env:NODE_ENV="production"; npm start
```

---

## Using on Mobile (iPhone & Android)

Mobile browsers (Safari on iOS, Chrome on Android) **require HTTPS** to grant Camera, Microphone, and GPS access—plain `http://<LAN-IP>:5173` addresses are blocked by mobile browsers.

### Option 1: Instant HTTPS Tunnel (Recommended for iPhone & Android)
1. Start EchoMap on your computer:
   ```bash
   npm run dev
   ```
2. In a second terminal, expose Vite (`5173`) over HTTPS with Cloudflare Quick Tunnel (`vite.config.ts` already sets `allowedHosts: true`):
   ```bash
   npx cloudflared tunnel --url http://localhost:5173
   ```
   *(You can also use `ngrok http 5173`.)*
3. Open the generated `https://....trycloudflare.com/` (or `/capture`) URL on your phone in a **regular (non-Private) browser tab**.
4. Allow **Camera**, **Microphone**, and **Location** when prompted, open **Settings** in the top-right bar to paste your Gemini API key, and tap **Start live** (or **Quick pin**) in the control dock under the camera.
5. Open `http://localhost:5173/` (or `/map`) on your desktop browser to watch pins and thumbnails appear live over WebSocket.

### Option 2: Same Wi-Fi Without a Tunnel (Android Chrome Only)
1. Connect your phone and computer to the same Wi-Fi network and note the **Network** URL printed by Vite (e.g., `http://192.168.x.x:5173`).
2. In Android Chrome, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, enable the flag, add `http://<your-pc-ip>:5173`, and relaunch Chrome.
3. Open `http://<your-pc-ip>:5173/capture` on your phone and `http://localhost:5173/map` on your desktop.

### iPhone Safari Permissions & GPS Accuracy Checklist
- **Avoid Private Browsing:** Safari Private Mode resets site permissions and clears `localStorage` (removing your saved Gemini API key between sessions).
- **Enable System Location Services for Safari:** Even if Safari's per-site **Website Settings -> Location** is set to **Allow**, iOS will block geolocation if system-level Safari access is off:
  1. Open iPhone **Settings -> Privacy & Security -> Location Services** and make sure **Location Services** is **ON**.
  2. Tap **Safari Websites** -> set **Allow Location Access** to **While Using the App**.
  3. Toggle **Precise Location** **ON** (without Precise Location, iOS blurs coordinates by 1–5 km).
- **Retry / Refresh GPS:** EchoMap sequences GPS permission after camera setup and provides a **Retry GPS** (or **Refresh GPS**) button in the Capture control dock to trigger a fresh high-accuracy fix from a user tap.

---

## Troubleshooting & Capture Tips

- **Voice Pinning (`"Pin this"` / `"Remember this"`):** While **Gemini Live** is active, saying *"pin this"*, *"remember this location"*, or *"save this"* triggers the `pin_memory` tool (with an automatic voice-intent captioning fallback if Gemini responds conversationally without emitting a tool call).
- **Silent Capture (`Quick Pin`):** Tap **Quick Pin** anytime—without speaking—to snap a thumbnail and automatically generate a Gemini title, visual description, and category.
- **No Mobile HTTPS / Testing on Laptop:** Open top-right **Settings** and enable **Simulate GPS and camera** to test the full pipeline with a synthetic camera feed and selectable GPS presets.

---

## Architecture & Project Structure

```text
EchoMap/
├── index.html                  # App shell, Google Fonts (Geist / Geist Mono)
├── package.json                # Scripts & dependencies
├── vite.config.ts              # Vite dev server & /api, /ws proxy to port 3001
├── vitest.config.ts            # Vitest Node test runner config
├── shared/
│   └── types.ts                # Shared Memory, CreateMemoryInput, and WsMessage types
├── server/
│   ├── index.ts                # HTTP + WebSocket server entrypoint (default port 3001)
│   ├── app.ts                  # Express routes, validation, and /ws broadcaster
│   ├── store.ts                # Local JSON file persistence (data/memories.json)
│   └── app.test.ts             # API and WebSocket broadcast unit tests
└── src/
    ├── main.tsx                # App mount & Leaflet CSS import
    ├── App.tsx                 # Unified Split/Capture/Map workspace, theme & WebSocket sync
    ├── styles/
    │   └── theme.css           # High-contrast Dark/Light tokens & layout styles
    ├── components/
    │   ├── CapturePanel.tsx    # Camera viewport, status toolbar, companion caption & control dock
    │   ├── MapPanel.tsx        # Leaflet OSM view, live GPS dot, floating memories list/detail panel
    │   ├── SettingsDrawer.tsx  # Global top-right Settings dialog (API key, thumbnails, sim mode)
    │   ├── TopNav.tsx          # Split/Capture/Map switcher, Live Sync, theme & Settings button
    │   └── LiveAnnouncer.tsx   # Polite aria-live screen reader announcer
    └── lib/
        ├── api.ts              # REST helpers and reconnecting WebSocket client
        ├── geminiLive.ts       # Gemini 4 Live session client & frame captioning
        └── media.ts            # 16kHz PCM mic, 24kHz PCM player, 1 FPS JPEG & GPS helpers
```

---

## API & Memory Schema

### Endpoints
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check (`{ ok: true }`) |
| `GET` | `/api/memories` | List all memories sorted newest-first |
| `POST` | `/api/memories` | Validate & store a memory, then broadcast `memory:created` over `/ws` |
| `DELETE` | `/api/memories/:id` | Delete a memory by ID and broadcast `memory:deleted` over `/ws` |
| `WS` | `/ws` | Real-time sync (`connected`, `memory:created`, `memory:deleted`) |

### Memory JSON Schema
```json
{
  "id": "mem_1733371200000",
  "title": "Accessible Ramp - North Entrance",
  "description": "Step-free concrete ramp next to the blue awning, well-lit.",
  "category": "accessibility",
  "spokenTranscript": "Remember this is the step-free entrance for next time.",
  "lat": 30.2689,
  "lng": 78.0061,
  "accuracyMeters": 12,
  "thumbnailDataUrl": null,
  "createdAt": "2026-12-05T09:30:00Z"
}
```
Supported `category` values: `"accessibility"`, `"landmark"`, `"object"`, `"personal"`.
