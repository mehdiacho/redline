# REDLINE

Top-down 2D arcade drift racer (Tier 1 · Racing) with **3 visual worlds** (*VALLE* Vintage Rally, *TOUGE* Midnight Pass, *GP-01* Pit-Wall Broadcast), **Solo Time Trial + saved PB ghost**, **Local 1–3P** on one keyboard or Xbox controllers, and **Online Rooms (2–8P)** powered by Cloudflare Workers + Durable Objects.

## Controls

- **Solo / Online:** `WASD` or `Arrow Keys` to drive · `Shift` / `Space` for Nitro · `C` to toggle camera
- **Local 1–3P (one keyboard):**
  - **P1:** `W A S D` + `Left Shift` (`Q`/`E`)
  - **P2:** `I J K L` + `Space` (`U`/`O`)
  - **P3:** `Arrow Keys` + `Right Shift` (`/`/`Enter`)
- **Xbox Controllers (Gamepad API):** Left Stick / D-Pad = Steer · `RT` / `A` = Gas · `LT` / `X` = Brake · `B` / `RB` = Nitro (supports up to 3 controllers simultaneously)
- **Mobile:** On-screen left/right steer + Brake & Nitro (auto-accelerate)

## Scripts

```powershell
npm install
npm run dev      # Vite (:5174) + Wrangler Durable Objects (:8788)
npm test         # Physics & track unit tests
npm run typecheck
npm run build
$env:CLOUDFLARE_ACCOUNT_ID="<your-account-id>"; npm run deploy
```
