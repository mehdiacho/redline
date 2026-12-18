# REDLINE — Navigation & UX Flows

Defines what the player sees, what is focusable in console mode (`data-nav="true"`), and where `B` / `Esc` / `☰` / `⧉` go from every screen.

## Screen Hierarchy (Context-Aware Back)

```
Games Hub (games.mehdiacho.dev)
  └── REDLINE: 01 Mode Select (Solo | Local | Online)
        ├── 02 Circuit Select (VALLE | TOUGE | GP-01)
        │     └── 03 Race Setup (Laps, Local Drivers, Camera, Start)
        │           └── Active Race (Solo / Local)
        │                 └── Finish Podium (Race Again | Setup)
        └── 02 Online Join / Create
              └── Online Lobby (Room Code, Roster, Circuit, Laps, Start)
                    └── Active Race (Online)
                          └── Finish Podium (Race Again | Lobby)
```

## Back (`B` / `Esc`) Behavior
- **Settings (`☰`) or Controls (`⧉`) drawer open** → closes the drawer only (never changes the underlying screen).
- **Finish Podium** → returns to `03 Race Setup` (Solo/Local) or `Online Lobby` (Online host).
- **03 Race Setup** → returns to `02 Circuit Select`.
- **02 Circuit Select** → returns to `01 Mode Select`.
- **02 Online Join / Online Lobby** → returns to `01 Mode Select`.
- **01 Mode Select** → stays safely on Mode Select (use `☰ Menu → Return to Games Hub` or click `← HUB` so a stray `B` never exits the game).
- **Active Race** → `Esc` or `☰` opens Pause/Settings drawer.

## Pause & Input Locking
- **Solo & Local modes:** Opening `☰` (Settings) or `⧉` (Controls) freezes the physics loop, race timer, countdown, ghost recording, and silences engine/drift audio. Resuming picks up from the exact frozen millisecond.
- **Online mode:** Opening a drawer locks driving inputs (car coasts) while the live multiplayer race timer continues running; a banner explicitly notes this.

## Global Overlays
- **`☰` (Xbox Menu / `M` in menus / `Esc` in race):** Settings & Pause Drawer — `SFX Volume`, `Music Volume`, `Resume`, plus contextual `Restart Race`, `Exit to Mode Select`, and `Return to Games Hub`.
- **`⧉` (Xbox View):** Controls Quick-Reference Sheet — Xbox controller + keyboard mappings.
