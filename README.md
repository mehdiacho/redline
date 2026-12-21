<div align="center">

# REDLINE

**Top-down 2D arcade drift racer with 3 distinct visual worlds, saved PB ghosts, 1–3P couch multiplayer, full Xbox controller support, and 2–8P online rooms on Cloudflare Durable Objects.**

<p>
  <a href="https://games.mehdiacho.dev/redline/"><strong>Play Live</strong></a>
  ·
  <a href="https://games.mehdiacho.dev/">Games Hub</a>
  ·
  <a href="docs/FLOWS.md">UX &amp; Navigation Flows</a>
  ·
  <a href="https://github.com/mehdiacho/redline/issues">Report Bug</a>
  ·
  <a href="https://github.com/mehdiacho/redline/issues">Request Feature</a>
</p>

[![Live](https://img.shields.io/badge/Live-games.mehdiacho.dev%2Fredline-ef4444?style=flat-square&logo=cloudflare&logoColor=white)](https://games.mehdiacho.dev/redline/)
[![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Gamepad%20%7C%20Mobile-334155?style=flat-square)](https://games.mehdiacho.dev/redline/)
[![Players](https://img.shields.io/badge/Players-1%E2%80%933P%20Local%20%7C%202%E2%80%938P%20Online-0ea5e9?style=flat-square)](https://games.mehdiacho.dev/redline/)

</div>

---

## Previews

<div align="center">
  <img src="docs/assets/gameplay_valle.png" alt="REDLINE live gameplay on VALLE circuit" width="900" />
</div>

| Solo Time Trial (`PB Ghost`) | Local Couch Battle (`1–3P`) | Online Global Grid (`2–8P`) |
| :---: | :---: | :---: |
| ![Solo Mode Art](public/art/redline-solo.jpg) | ![Local Mode Art](public/art/redline-local.jpg) | ![Online Mode Art](public/art/redline-online.jpg) |

<details>
  <summary><strong>Table of Contents</strong></summary>

- [Previews](#previews)
- [Features](#features)
- [Circuits](#circuits)
- [Controls](#controls)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Repo Layout](#repo-layout)
- [Quick Start](#quick-start)
- [Related Repositories](#related-repositories)
- [Contributing](#contributing)
- [License](#license)

</details>

---

## Features

- **Three Game Modes:**
  - **Solo Time Trial:** Race 1–10 laps and chase your own locally saved holographic personal-best ghost per circuit and lap count.
  - **Local Couch Battle (1–3P):** Share one keyboard or mix in up to 3 plug-and-play Xbox/standard controllers on a single screen.
  - **Online Rooms (2–8P):** Shareable 4-character room codes (`?room=CODE`) powered by Cloudflare Workers and SQLite-backed Durable Objects with 20 Hz WebSocket snapshot sync, host migration, and session reconnection.
- **2D Arcade Drift Physics & Nitro:** Shared deterministic physics (`src/shared/physics.ts`) with lateral drift grip transitions, off-track drag, drift-charged nitro, glowing track boost pads, and sequential checkpoint validation.
- **Console-First Navigation & True Pause:** Spatial keyboard & gamepad menu navigation (`useMenuNav`), Xbox `☰` Settings & Pause drawer (freezes physics, timer, ghost recording, and audio in Solo/Local), and `⧉` Controls sheet — documented in [docs/FLOWS.md](docs/FLOWS.md).
- **Procedural Web Audio Engine:** Zero-asset synthesized audio (`src/client/audio.ts`) with dual soundtracks (104 BPM lounge-synth lobby, 136 BPM driving synthwave race), RPM-mapped engine hum, tire drift screech, and independent SFX/Music sliders.
- **8 Car Liveries & Dual Camera Modes:** Pick from 8 motorsport liveries and toggle mid-race (`C`) between full-circuit overview and follow-cam.

---

## Circuits

| Circuit | Theme | Setting | Style | Boost Pads |
| :--- | :--- | :--- | :--- | :---: |
| **VALLE** | Vintage Rally Diorama | `ITA · 1974` | `FLOW` | 2 |
| **TOUGE** | Midnight Mountain Pass | `JPN · 02:14` | `DRIFT` | 3 |
| **GP-01** | Pit-Wall Broadcast Circuit | `MCO · TELEMETRY` | `FAST` | 3 |

---

## Controls

| Mode / Device | Steer / Drive | Nitro / Boost | Camera / Menus |
| :--- | :--- | :--- | :--- |
| **Solo / Online (Keyboard)** | `W A S D` or `Arrow Keys` | `Shift` / `Space` | `C` Camera · `Esc` / `M` Pause |
| **Local P1 (Shared Keyboard)** | `W A S D` | `Left Shift` | `Esc` Pause |
| **Local P2 (Shared Keyboard)** | `I J K L` | `Space` | — |
| **Local P3 (Shared Keyboard)** | `Arrow Keys` | `Right Shift` | — |
| **Xbox Controllers (up to 3)** | Left Stick / D-Pad · `RT`/`A` Gas · `LT`/`X` Brake | `B` / `RB` | `☰` Pause · `⧉` Controls |
| **Mobile Touch** | On-screen Left / Right (auto-accelerate) | On-screen Brake & Nitro | Touch UI |

---

## Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Client (React 19 + HTML5 Canvas)"]
        UI["Staged Console UI<br/>App.tsx · useMenuNav.ts"]
        Canvas["RaceCanvas.tsx<br/>2D Renderer & Game Loop"]
        Input["InputManager<br/>Keyboard · Gamepad · Touch"]
        Audio["RaceAudio<br/>Procedural Web Audio Synth"]
        Input --> Canvas
        Canvas --> Audio
        UI <--> Canvas
    end

    subgraph Shared["Shared Core (src/shared)"]
        Physics["physics.ts<br/>Drift, Nitro, Checkpoints"]
        Tracks["tracks.ts<br/>Spline Circuits & Boost Pads"]
    end

    subgraph Edge["Cloudflare Workers Edge"]
        Worker["Worker Router<br/>/redline/* · /api/rooms/*"]
        DO["RaceRoom Durable Object<br/>WebSockets (20 Hz) · SQLite KV"]
        Assets["Static Assets (dist/client)"]
        Worker --> Assets
        Worker <--> DO
    end

    Canvas --> Shared
    UI <-->|HTTP / WebSocket| Worker
```

---

## Tech Stack

<p align="center">
  <img src="https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite_6-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/Durable_Objects-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Durable Objects" />
  <img src="https://img.shields.io/badge/HTML5_Canvas-E34F26?style=for-the-badge&logo=html5&logoColor=white" alt="HTML5 Canvas" />
  <img src="https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest" />
</p>

- **Frontend:** React 19, TypeScript 5.8, Vite 6, HTML5 2D Canvas, Gamepad API, Web Audio API
- **Backend & Hosting:** Cloudflare Workers + SQLite-backed Durable Objects (Wrangler 4)
- **Testing:** Vitest 3 (`src/shared/physics.test.ts`)

---

## Repo Layout

```text
redline/
├── docs/
│   ├── FLOWS.md                 # Screen hierarchy, back-button rules, pause & overlay UX
│   └── assets/                  # Live gameplay screenshots
├── public/art/                  # Mode key-art banners (solo, local, online)
├── src/
│   ├── client/
│   │   ├── components/
│   │   │   └── RaceCanvas.tsx   # 2D track/car/particle renderer & race loop
│   │   ├── App.tsx              # Staged console menus, online lobby, HUD & drawers
│   │   ├── audio.ts             # Procedural Web Audio synth (lobby + race music & SFX)
│   │   ├── input.ts             # Keyboard (1–3P), Xbox Gamepad API & touch input
│   │   └── useMenuNav.ts        # Spatial controller/keyboard menu navigation hook
│   ├── shared/
│   │   ├── physics.ts           # 2D drift physics, nitro, boost pads & lap checkpoints
│   │   ├── physics.test.ts      # Vitest unit tests for tracks & physics
│   │   ├── tracks.ts            # VALLE, TOUGE, and GP-01 spline circuit definitions
│   │   └── types.ts             # Shared game state, liveries & WebSocket message types
│   └── worker/
│       ├── index.ts             # Worker router (/redline/* assets & /api/rooms/*)
│       └── room.ts              # RaceRoom Durable Object (2–8P WebSocket rooms)
├── vite.config.ts               # Base /redline/, dev server (:5174) & Worker proxy (:8788)
└── wrangler.jsonc               # Cloudflare Workers & Durable Objects (SQLite) config
```

---

## Quick Start

### Prerequisites

- **Node.js** (LTS recommended) and **npm**
- **Cloudflare account** (only required for `npm run deploy`)

### Install & Run Locally

```bash
npm install
npm run dev
```

- **Vite frontend:** http://localhost:5174/redline/
- **Wrangler Worker + Durable Objects:** http://127.0.0.1:8788 (proxied automatically for `/api` and WebSockets)

### Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Run Vite (`:5174`) and Wrangler (`:8788`) together |
| `npm test` | Run Vitest unit tests for track geometry and drift physics |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Build production client bundle to `dist/client` |
| `npm run deploy` | Build client and deploy Worker + Durable Objects via Wrangler |

### Deploy (Cloudflare Workers)

```powershell
$env:CLOUDFLARE_ACCOUNT_ID="<your-account-id>"
npm run deploy
```

---

## Related Repositories

<div align="center">

[![mehdiacho/chain-react](https://github-stats-extended.vercel.app/api/pin/?username=mehdiacho&repo=chain-react&bg_color=161B22&text_color=c9d1d9&title_color=58a6ff&icon_color=58a6ff&border_radius=8&hide_border=true&description_lines_count=2)](https://github.com/mehdiacho/chain-react)

</div>

---

## Artwork

The mode key-art banners (`public/art/redline-solo.jpg`, `redline-local.jpg`, `redline-online.jpg`) are **AI-generated**. This is a solo hobby project built for fun with no art budget, so AI art is used as a free placeholder for now.

If you're an artist who would like to contribute original artwork or collaborate on replacing the AI-generated art in this project, feel free to reach out at [mehdiacho@gmail.com](mailto:mehdiacho@gmail.com) — I'm very open to replacing it with real human-made art.

## Contributing

Issues and pull requests are welcome. For major gameplay or track changes, please open an issue first to discuss what you would like to change.

## License

All Rights Reserved.
