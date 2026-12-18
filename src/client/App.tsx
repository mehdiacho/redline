import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getBuiltTrack, TRACK_DEFS, TRACK_LIST } from "../shared/tracks";
import {
  CAR_LIVERIES,
  type ClientMessage,
  type GameMode,
  type GhostRecording,
  type NetCarSnapshot,
  type RoomState,
  type ServerMessage,
  type TrackId,
} from "../shared/types";
import { raceAudio } from "./audio";
import {
  RaceCanvas,
  type HudSnapshot,
  type LocalDriverConfig,
} from "./components/RaceCanvas";
import {
  getConnectedGamepadCount,
  InputManager,
  KEY_BINDINGS,
} from "./input";
import { useMenuNav } from "./useMenuNav";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type MenuStage = "mode" | "circuit" | "setup" | "online-join";
type DrawerKind = "none" | "settings" | "controls";

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, val: string): void {
  try {
    localStorage.setItem(key, val);
  } catch {
    // Ignore storage errors
  }
}

function getSessionId(): string {
  let id = safeGet("redline-session-id");
  if (!id) {
    id = crypto.randomUUID();
    safeSet("redline-session-id", id);
  }
  return id;
}

function getRoomFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get("room") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function setRoomInUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  window.history.replaceState({}, "", url.toString());
}

function formatTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const hundredths = Math.floor((clamped % 1000) / 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )}.${String(hundredths).padStart(2, "0")}`;
}

function loadGhost(trackId: TrackId, totalLaps: number): GhostRecording | null {
  const raw = safeGet(`redline-ghost-${trackId}-${totalLaps}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GhostRecording;
    if (parsed && Array.isArray(parsed.frames) && typeof parsed.timeMs === "number") {
      return parsed;
    }
  } catch {
    // Ignore corrupt ghost
  }
  return null;
}

const MODE_CARDS: Array<{
  id: GameMode;
  kicker: string;
  title: string;
  desc: string;
  meta: string;
  art: string;
  accent: string;
  tint: string;
}> = [
  {
    id: "solo",
    kicker: "01 · TIME TRIAL",
    title: "SOLO",
    desc: "Push every apex against the clock and chase your own saved holographic personal-best ghost.",
    meta: "1 PLAYER · PB GHOST",
    art: `${BASE}/art/redline-solo.jpg`,
    accent: "#ef4444",
    tint: "linear-gradient(180deg, rgba(185,28,28,0.18) 0%, rgba(12,10,12,0.88) 78%)",
  },
  {
    id: "local",
    kicker: "02 · COUCH BATTLE",
    title: "LOCAL",
    desc: "Share one screen with up to 3 players on a single keyboard or mix in plug-and-play Xbox controllers.",
    meta: "2–3 PLAYERS · SAME PC",
    art: `${BASE}/art/redline-local.jpg`,
    accent: "#38bdf8",
    tint: "linear-gradient(180deg, rgba(3,105,161,0.22) 0%, rgba(10,14,22,0.88) 78%)",
  },
  {
    id: "online",
    kicker: "03 · GLOBAL GRID",
    title: "ONLINE",
    desc: "Host a private room code and race up to 8 friends live with smooth ghost-pack netcode.",
    meta: "2–8 PLAYERS · LIVE ROOM",
    art: `${BASE}/art/redline-online.jpg`,
    accent: "#f59e0b",
    tint: "linear-gradient(180deg, rgba(180,83,9,0.2) 0%, rgba(12,12,24,0.88) 78%)",
  },
];

function TrackMiniSvg({ trackId, color }: { trackId: TrackId; color: string }) {
  const d = useMemo(() => {
    const t = getBuiltTrack(trackId);
    const pts = t.samples.filter((_, i) => i % 4 === 0);
    if (pts.length === 0) return "";
    return (
      `M ${pts[0].x.toFixed(0)} ${pts[0].y.toFixed(0)} ` +
      pts
        .slice(1)
        .map((p) => `L ${p.x.toFixed(0)} ${p.y.toFixed(0)}`)
        .join(" ") +
      " Z"
    );
  }, [trackId]);

  return (
    <svg viewBox="0 0 1600 960" className="mini-track-svg" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="rgba(0,0,0,0.35)"
        strokeWidth="92"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="48"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function App() {
  const [stage, setStage] = useState<MenuStage>(() =>
    getRoomFromUrl() ? "online-join" : "mode"
  );
  const [selectedMode, setSelectedMode] = useState<GameMode>(() =>
    getRoomFromUrl() ? "online" : "solo"
  );
  const [hoveredMode, setHoveredMode] = useState<GameMode>("solo");
  const [trackId, setTrackId] = useState<TrackId>("valle");
  const [totalLaps, setTotalLaps] = useState<number>(3);
  const [drawer, setDrawer] = useState<DrawerKind>("none");
  const [inputMode, setInputMode] = useState<"pointer" | "keyboard" | "gamepad">(
    "pointer"
  );

  // Local 1-3P setup
  const [localCount, setLocalCount] = useState<2 | 3>(2);
  const [localNames, setLocalNames] = useState<string[]>([
    safeGet("redline-name") || "P1",
    "P2",
    "P3",
  ]);

  // Active local/solo race state
  const [inLocalRace, setInLocalRace] = useState(false);
  const [raceSeed, setRaceSeed] = useState(1);

  // Online room state
  const [driverName, setDriverName] = useState(
    () => safeGet("redline-name") || "Driver"
  );
  const [joinCodeInput, setJoinCodeInput] = useState(() => getRoomFromUrl());
  const [roomCode, setRoomCode] = useState<string | null>(() => {
    const c = getRoomFromUrl();
    return c || null;
  });
  const [onlineState, setOnlineState] = useState<RoomState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Camera & HUD
  const [followCam, setFollowCam] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 760 : false
  );
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? "ontouchstart" in window || navigator.maxTouchPoints > 0
      : false
  );
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [gamepadCount, setGamepadCount] = useState<number>(() =>
    getConnectedGamepadCount()
  );

  // Audio volumes (50% = baseline, 100% = ~2.4x louder)
  const [sfxVol, setSfxVol] = useState<number>(() => {
    const n = Number(safeGet("redline-sfx-vol"));
    return Number.isFinite(n) && safeGet("redline-sfx-vol") !== null ? n : 50;
  });
  const [musicVol, setMusicVol] = useState<number>(() => {
    const n = Number(safeGet("redline-music-vol"));
    return Number.isFinite(n) && safeGet("redline-music-vol") !== null ? n : 50;
  });

  const [ghostVersion, setGhostVersion] = useState(0);
  const bestGhost = useMemo(
    () => loadGhost(trackId, totalLaps),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trackId, totalLaps, ghostVersion]
  );

  const inputRef = useRef<InputManager>(new InputManager());
  const wsRef = useRef<WebSocket | null>(null);
  const sessionIdRef = useRef<string>(getSessionId());
  const remoteSnapshotsRef = useRef<Map<string, NetCarSnapshot>>(new Map());
  const serverClockOffsetRef = useRef<number>(0);

  useEffect(() => {
    const mgr = inputRef.current;
    mgr.attach();

    const updatePads = () => {
      const count = getConnectedGamepadCount();
      setGamepadCount(count);
      if (count > 0) setInputMode((m) => (m === "pointer" ? "gamepad" : m));
    };
    window.addEventListener("gamepadconnected", updatePads);
    window.addEventListener("gamepaddisconnected", updatePads);
    const padPoll = window.setInterval(updatePads, 1200);

    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyC" && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          setFollowCam((f) => !f);
        }
      }
    };
    window.addEventListener("keydown", onKey);

    const onTouchStart = () => {
      setIsTouchDevice(true);
      mgr.touch.active = true;
    };
    window.addEventListener("touchstart", onTouchStart, { once: true });

    return () => {
      mgr.detach();
      window.removeEventListener("gamepadconnected", updatePads);
      window.removeEventListener("gamepaddisconnected", updatePads);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onTouchStart);
      window.clearInterval(padPoll);
      raceAudio.updateTelemetry(false, 0, false, false);
    };
  }, []);

  useEffect(() => {
    raceAudio.setSfxVolume(sfxVol / 100);
    safeSet("redline-sfx-vol", String(sfxVol));
  }, [sfxVol]);

  useEffect(() => {
    raceAudio.setMusicVolume(musicVol / 100);
    safeSet("redline-music-vol", String(musicVol));
  }, [musicVol]);

  const sendWs = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const connectRoom = useCallback((rawCode: string, name: string) => {
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 3 || code.length > 8) {
      setError("Room code must be 3–8 letters/numbers.");
      return;
    }
    raceAudio.unlock();
    safeSet("redline-name", name);
    setDriverName(name);
    setError(null);
    setLoading(true);
    setSelectedMode("online");
    setRoomCode(code);
    setRoomInUrl(code);
  }, []);

  // Online WebSocket lifecycle with bounded exponential backoff
  useEffect(() => {
    if (!roomCode || !driverName.trim()) return;
    let cancelled = false;
    let retryTimer: number | null = null;
    let openedOnce = false;
    let attempts = 0;

    const open = () => {
      if (cancelled) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(
        `${proto}//${window.location.host}${BASE}/api/rooms/${encodeURIComponent(
          roomCode
        )}/ws`
      );
      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (cancelled) return;
        openedOnce = true;
        attempts = 0;
        setConnected(true);
        setLoading(false);
        setError(null);
        ws.send(
          JSON.stringify({
            type: "join",
            sessionId: sessionIdRef.current,
            name: driverName.trim(),
          } satisfies ClientMessage)
        );
      });

      ws.addEventListener("message", (ev) => {
        if (cancelled || typeof ev.data !== "string") return;
        try {
          const msg = JSON.parse(ev.data) as ServerMessage;
          if (msg.type === "welcome") {
            serverClockOffsetRef.current = msg.serverNow - Date.now();
            setMyPlayerId(msg.playerId);
            setOnlineState(msg.state);
            remoteSnapshotsRef.current.clear();
          } else if (msg.type === "state") {
            serverClockOffsetRef.current = msg.serverNow - Date.now();
            setOnlineState((prev) => {
              if (
                prev &&
                prev.phase !== "countdown" &&
                msg.state.phase === "countdown"
              ) {
                remoteSnapshotsRef.current.clear();
                setDrawer("none");
                setRaceSeed((s) => s + 1);
              }
              return msg.state;
            });
          } else if (msg.type === "snapshots") {
            for (const c of msg.cars) {
              remoteSnapshotsRef.current.set(c.id, c);
            }
          } else if (msg.type === "error") {
            setError(msg.message);
          }
        } catch {
          // Ignore malformed payloads
        }
      });

      ws.addEventListener("close", () => {
        if (cancelled) return;
        setConnected(false);
        attempts += 1;
        if (!openedOnce && attempts >= 2) {
          setLoading(false);
          setError("Could not connect to room. Check the code and try again.");
          return;
        }
        if (attempts > 6) {
          setLoading(false);
          setError("Connection lost. Refresh or rejoin.");
          return;
        }
        retryTimer = window.setTimeout(
          open,
          Math.min(1000 * Math.pow(1.6, attempts - 1), 8000)
        );
      });
    };

    open();
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [roomCode, driverName]);

  const handleCreateRoom = async () => {
    raceAudio.unlock();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/rooms`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to create room");
      const data = (await res.json()) as { code: string };
      connectRoom(data.code, driverName.trim() || "Driver");
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : "Could not create room");
    }
  };

  const leaveEverything = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    setRoomCode(null);
    setOnlineState(null);
    setMyPlayerId(null);
    setInLocalRace(false);
    setHud(null);
    setError(null);
    setDrawer("none");
    setStage("mode");
    setRoomInUrl(null);
    raceAudio.updateTelemetry(false, 0, false, false);
  }, []);

  const handleStartLocal = useCallback(() => {
    raceAudio.unlock();
    safeSet("redline-name", localNames[0] || "P1");
    setError(null);
    setDrawer("none");
    setHud(null);
    setRaceSeed((s) => s + 1);
    setInLocalRace(true);
  }, [localNames]);

  const handleSaveGhost = useCallback((rec: GhostRecording) => {
    safeSet(
      `redline-ghost-${rec.trackId}-${rec.totalLaps}`,
      JSON.stringify(rec)
    );
    setGhostVersion((v) => v + 1);
  }, []);

  const handleSendCarState = useCallback(
    (snap: NetCarSnapshot) => {
      sendWs({
        type: "car_state",
        x: snap.x,
        y: snap.y,
        angle: snap.angle,
        speed: snap.speed,
        isDrifting: snap.isDrifting,
        isBoosting: snap.isBoosting,
        isBraking: snap.isBraking,
        lap: snap.lap,
        progress: snap.progress,
        finished: snap.finished,
        finishTimeMs: snap.finishTimeMs,
        bestLapMs: snap.bestLapMs,
      });
    },
    [sendWs]
  );

  const isOnlineRacing = Boolean(
    onlineState &&
      (onlineState.phase === "countdown" ||
        onlineState.phase === "racing" ||
        onlineState.phase === "finished")
  );
  const isRacing = inLocalRace || isOnlineRacing;

  const activeTrackId: TrackId = onlineState ? onlineState.trackId : trackId;
  const activeTrack = TRACK_DEFS[activeTrackId];
  const activeTotalLaps =
    onlineState && (isOnlineRacing || selectedMode === "online")
      ? onlineState.totalLaps
      : totalLaps;

  const localDrivers: LocalDriverConfig[] = useMemo(() => {
    if (isOnlineRacing && onlineState && myPlayerId) {
      const me = onlineState.players.find((p) => p.id === myPlayerId);
      if (!me) return [];
      return [{ id: me.id, name: me.name, liveryIndex: me.liveryIndex }];
    }
    if (selectedMode === "local") {
      return Array.from({ length: localCount }, (_, i) => ({
        id: `local-${i}`,
        name: localNames[i]?.trim() || `P${i + 1}`,
        liveryIndex: i,
      }));
    }
    return [{ id: "solo-0", name: driverName.trim() || "Driver", liveryIndex: 0 }];
  }, [isOnlineRacing, onlineState, myPlayerId, selectedMode, localCount, localNames, driverName]);

  const onlineMe = onlineState?.players.find((p) => p.id === myPlayerId) ?? null;
  const isOnlineHost = Boolean(onlineMe?.isHost);

  // Switch music track automatically between Lobby lounge and high-energy Race synthwave
  useEffect(() => {
    const isActivelyRacing = Boolean(
      (inLocalRace && !hud?.allFinished) ||
        (onlineState &&
          (onlineState.phase === "countdown" || onlineState.phase === "racing"))
    );
    raceAudio.setMusicTrack(isActivelyRacing ? "race" : "lobby");
  }, [inLocalRace, hud?.allFinished, onlineState]);

  const menuNavEnabled = Boolean(
    !isRacing || hud?.allFinished || drawer !== "none"
  );

  const scopeKey = `${isRacing ? "race" : onlineState ? "lobby" : stage}-${drawer}-${
    hud?.allFinished ? "fin" : ""
  }`;

  const handleBack = useCallback(() => {
    if (drawer !== "none") {
      setDrawer("none");
      return;
    }
    if (hud?.allFinished) {
      if (isOnlineRacing && isOnlineHost) {
        sendWs({ type: "return_lobby" });
      } else if (!isOnlineRacing) {
        setInLocalRace(false);
        setHud(null);
        setStage("setup");
      }
      return;
    }
    if (onlineState) {
      leaveEverything();
      return;
    }
    if (stage === "setup") {
      setStage("circuit");
    } else if (stage === "circuit" || stage === "online-join") {
      setStage("mode");
      setError(null);
    }
    // On root stage ("mode"), B stays safely inside REDLINE so a stray press
    // never drops the user back to the Hub; use Menu (☰) -> Return to Games Hub.
  }, [drawer, hud?.allFinished, isOnlineRacing, isOnlineHost, onlineState, stage, leaveEverything, sendWs]);

  const handleMenuBtn = useCallback(() => {
    raceAudio.unlock();
    setDrawer((d) => (d === "settings" ? "none" : "settings"));
  }, []);

  const handleViewBtn = useCallback(() => {
    raceAudio.unlock();
    setDrawer((d) => (d === "controls" ? "none" : "controls"));
  }, []);

  const handleBumper = useCallback(
    (side: "lb" | "rb") => {
      if (drawer !== "none" || isRacing || onlineState) return;
      if (stage === "circuit") {
        const idx = TRACK_LIST.findIndex((t) => t.id === trackId);
        const next = Math.max(
          0,
          Math.min(TRACK_LIST.length - 1, idx + (side === "rb" ? 1 : -1))
        );
        if (next !== idx) {
          const nextId = TRACK_LIST[next].id;
          setTrackId(nextId);
          const el = document.querySelector<HTMLElement>(`[data-track-id="${nextId}"]`);
          el?.focus({ preventScroll: true });
          raceAudio.playUiMove();
        }
      }
    },
    [drawer, isRacing, onlineState, stage, trackId]
  );

  const handleRowAdjust = useCallback(
    (dir: "left" | "right", el: HTMLElement): boolean => {
      const kind = el.getAttribute("data-stepper");
      if (!kind) return false;
      const delta = dir === "right" ? 1 : -1;
      if (kind === "laps") {
        setTotalLaps((cur) => (delta > 0 ? 5 : 3));
        return true;
      }
      if (kind === "players") {
        setLocalCount((cur) => (delta > 0 ? 3 : 2));
        return true;
      }
      if (kind === "camera") {
        setFollowCam((f) => !f);
        return true;
      }
      return false;
    },
    []
  );

  const onNavMove = useCallback(() => {
    raceAudio.unlock();
    raceAudio.playUiMove();
  }, []);

  const onNavConfirm = useCallback(() => {
    raceAudio.unlock();
    raceAudio.playUiConfirm();
  }, []);

  useMenuNav({
    enabled: menuNavEnabled,
    scopeKey,
    allowGlobalButtons: true,
    onInputMode: setInputMode,
    onMove: onNavMove,
    onConfirm: onNavConfirm,
    onBack: handleBack,
    onMenu: handleMenuBtn,
    onView: handleViewBtn,
    onBumper: handleBumper,
    onRowAdjust: handleRowAdjust,
  });

  const copyInvite = async () => {
    if (!onlineState) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${import.meta.env.BASE_URL}?room=${onlineState.code}`
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const setTouch = (patch: Partial<InputManager["touch"]>) => {
    raceAudio.unlock();
    inputRef.current.touch = {
      ...inputRef.current.touch,
      active: true,
      ...patch,
    };
  };

  const localHudCars = useMemo(() => {
    if (!hud) return [];
    const localIds = new Set(localDrivers.map((d) => d.id));
    return localDrivers
      .map((d) => hud.cars.find((c) => c.id === d.id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c && localIds.has(c.id)));
  }, [hud, localDrivers]);

  // Dynamic full-bleed background theme for staged menu
  const stageBgStyle = useMemo(() => {
    if (stage === "mode") {
      const m = MODE_CARDS.find((c) => c.id === hoveredMode) ?? MODE_CARDS[0];
      return {
        backgroundImage: `linear-gradient(120deg, rgba(10,11,15,0.82), rgba(10,11,15,0.62)), url('${m.art}')`,
      };
    }
    if (stage === "online-join" || onlineState) {
      return {
        backgroundImage: `linear-gradient(120deg, rgba(10,12,24,0.88), rgba(16,18,32,0.72)), url('${BASE}/art/redline-online.jpg')`,
      };
    }
    if (activeTrack.theme.id === "rally") {
      return {
        backgroundImage: `radial-gradient(circle at 80% 25%, rgba(217,78,52,0.28), transparent 55%), linear-gradient(135deg, #2d261e 0%, #4b3f2f 48%, #211c16 100%)`,
      };
    }
    if (activeTrack.theme.id === "midnight") {
      return {
        backgroundImage: `radial-gradient(circle at 75% 20%, rgba(245,158,11,0.26), transparent 50%), linear-gradient(135deg, #090d18 0%, #141c30 55%, #07090f 100%)`,
      };
    }
    return {
      backgroundImage: `radial-gradient(circle at 78% 22%, rgba(239,35,60,0.3), transparent 52%), linear-gradient(135deg, #111418 0%, #1f252b 55%, #0c0e11 100%)`,
    };
  }, [stage, hoveredMode, onlineState, activeTrack.theme.id]);

  const isPad = inputMode === "gamepad";

  return (
    <div
      className="app-shell"
      data-input={inputMode}
      style={{ ["--accent" as string]: activeTrack.theme.hudAccent }}
    >
      {/* Topbar — non-focusable brand icon so controller never lands on pointless chrome */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-badge" aria-label="REDLINE">
            <span className="brand-slash" />
            <span className="brand-title">REDLINE</span>
          </div>
          {!isRacing && !onlineState && (
            <div className="stage-crumbs">
              <span className={stage === "mode" ? "active" : ""}>01 MODE</span>
              {selectedMode !== "online" ? (
                <>
                  <span>/</span>
                  <span className={stage === "circuit" ? "active" : ""}>
                    02 CIRCUIT
                  </span>
                  <span>/</span>
                  <span className={stage === "setup" ? "active" : ""}>
                    03 SETUP
                  </span>
                </>
              ) : (
                <>
                  <span>/</span>
                  <span className={stage === "online-join" ? "active" : ""}>
                    02 ROOM
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="topbar-right">
          {gamepadCount > 0 && (
            <span className="pad-pill">● PAD ×{gamepadCount}</span>
          )}
          {onlineState && (
            <span className={`room-pill ${connected ? "on" : "off"}`}>
              {connected ? onlineState.code : "SYNC"}
            </span>
          )}
          {/* Mouse-accessible utility buttons (not in controller data-nav tree) */}
          <a className="util-link" href="/" tabIndex={-1}>
            ← HUB
          </a>
          <button
            className="util-btn"
            tabIndex={-1}
            onClick={handleViewBtn}
            title="Controls (Xbox View ⧉)"
          >
            {isPad ? "⧉" : "?"} CONTROLS
          </button>
          <button
            className="util-btn"
            tabIndex={-1}
            onClick={handleMenuBtn}
            title="Settings (Xbox Menu ☰)"
          >
            ☰ MENU
          </button>
        </div>
      </header>

      {isRacing ? (
        <main className="race-stage">
          <RaceCanvas
            mode={isOnlineRacing ? "online" : selectedMode}
            trackId={activeTrackId}
            totalLaps={activeTotalLaps}
            raceSeed={raceSeed}
            localDrivers={localDrivers}
            onlineState={onlineState}
            myPlayerId={myPlayerId}
            remoteSnapshotsRef={remoteSnapshotsRef}
            serverClockOffsetRef={serverClockOffsetRef}
            followCam={followCam && localDrivers.length === 1}
            paused={!isOnlineRacing && drawer !== "none"}
            inputLocked={drawer !== "none"}
            inputRef={inputRef}
            bestGhost={bestGhost}
            onSaveGhost={handleSaveGhost}
            onSendCarState={handleSendCarState}
            onHudUpdate={setHud}
          />

          {hud && (
            <div className="hud-tower">
              <div className="tower-head">
                <span>{activeTrack.name}</span>
                <span>{activeTotalLaps} LAPS</span>
              </div>
              {hud.cars.map((c, idx) => {
                const liv = CAR_LIVERIES[c.liveryIndex % CAR_LIVERIES.length];
                return (
                  <div key={c.id} className="tower-row">
                    <span className="tower-pos">{idx + 1}</span>
                    <span className="tower-bar" style={{ background: liv.body }} />
                    <span className="tower-name">{c.name}</span>
                    <span className="tower-meta">
                      {c.finished && c.finishTimeMs !== null
                        ? formatTime(c.finishTimeMs)
                        : `L${Math.min(c.lap, activeTotalLaps)}/${activeTotalLaps}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {hud && <div className="hud-clock">{formatTime(hud.elapsedMs)}</div>}

          {hud && hud.countdownNum !== null && (
            <div className="countdown-overlay">
              <div className="lights-row">
                {[3, 2, 1].map((n) => (
                  <span
                    key={n}
                    className={`start-light ${
                      hud.countdownNum === 0
                        ? "go"
                        : hud.countdownNum !== null && hud.countdownNum <= n
                        ? "lit"
                        : ""
                    }`}
                  />
                ))}
              </div>
              <div className={`countdown-text ${hud.countdownNum === 0 ? "go" : ""}`}>
                {hud.countdownNum === 0 ? "GO!" : hud.countdownNum}
              </div>
            </div>
          )}

          {hud && hud.allFinished && (
            <div className="modal-backdrop" data-nav-scope="modal">
              <div className="finish-card">
                <div className="kicker">{activeTrack.name} · CHECKERED FLAG</div>
                <h2 className="finish-title">{hud.cars[0]?.name} WINS</h2>
                {hud.newPersonalBest && (
                  <div className="pb-badge">NEW PERSONAL BEST · GHOST SAVED</div>
                )}
                <div className="finish-list">
                  {hud.cars.map((c, i) => {
                    const liv = CAR_LIVERIES[c.liveryIndex % CAR_LIVERIES.length];
                    return (
                      <div key={c.id} className="finish-row">
                        <span className="f-pos">P{i + 1}</span>
                        <span className="tower-bar" style={{ background: liv.body }} />
                        <span className="f-name">{c.name}</span>
                        <span className="f-time">
                          {c.finishTimeMs !== null
                            ? formatTime(c.finishTimeMs)
                            : "--:--.--"}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="finish-btns">
                  {!isOnlineRacing ? (
                    <button
                      className="cta-btn"
                      data-nav="true"
                      data-nav-default="true"
                      onClick={() => {
                        setHud(null);
                        setRaceSeed((s) => s + 1);
                      }}
                    >
                      RACE AGAIN
                    </button>
                  ) : isOnlineHost ? (
                    <button
                      className="cta-btn"
                      data-nav="true"
                      data-nav-default="true"
                      onClick={() => sendWs({ type: "start_race" })}
                    >
                      RACE AGAIN
                    </button>
                  ) : (
                    <span className="wait-note">Waiting for host...</span>
                  )}
                  <button
                    className="sec-btn"
                    data-nav="true"
                    onClick={() => {
                      if (isOnlineRacing && isOnlineHost) {
                        sendWs({ type: "return_lobby" });
                      } else {
                        setInLocalRace(false);
                        setHud(null);
                        setStage("setup");
                      }
                    }}
                  >
                    SETUP
                  </button>
                </div>
              </div>
            </div>
          )}

          {localHudCars.length > 0 && (
            <div className="gauge-dock">
              {localHudCars.map((c) => {
                const liv = CAR_LIVERIES[c.liveryIndex % CAR_LIVERIES.length];
                return (
                  <div key={c.id} className="gauge-pod">
                    <div className="gauge-top">
                      <span className="gauge-dot" style={{ background: liv.body }} />
                      <span className="gauge-name">{c.name}</span>
                      <span className="gauge-spd">
                        {String(c.speedKmh).padStart(3, "0")} <small>KM/H</small>
                      </span>
                    </div>
                    <div className="boost-track">
                      <div className="boost-fill" style={{ width: `${c.boost}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {isTouchDevice && localDrivers.length === 1 && !hud?.allFinished && (
            <div className="touch-layer">
              <div className="touch-group">
                <button
                  className="touch-btn"
                  tabIndex={-1}
                  onPointerDown={() => setTouch({ left: true })}
                  onPointerUp={() => setTouch({ left: false })}
                  onPointerLeave={() => setTouch({ left: false })}
                  onPointerCancel={() => setTouch({ left: false })}
                >
                  ◀
                </button>
                <button
                  className="touch-btn"
                  tabIndex={-1}
                  onPointerDown={() => setTouch({ right: true })}
                  onPointerUp={() => setTouch({ right: false })}
                  onPointerLeave={() => setTouch({ right: false })}
                  onPointerCancel={() => setTouch({ right: false })}
                >
                  ▶
                </button>
              </div>
              <div className="touch-group">
                <button
                  className="touch-btn brake"
                  tabIndex={-1}
                  onPointerDown={() => setTouch({ brake: true })}
                  onPointerUp={() => setTouch({ brake: false })}
                  onPointerLeave={() => setTouch({ brake: false })}
                  onPointerCancel={() => setTouch({ brake: false })}
                >
                  BRK
                </button>
                <button
                  className="touch-btn boost"
                  tabIndex={-1}
                  onPointerDown={() => setTouch({ boost: true })}
                  onPointerUp={() => setTouch({ boost: false })}
                  onPointerLeave={() => setTouch({ boost: false })}
                  onPointerCancel={() => setTouch({ boost: false })}
                >
                  NITRO
                </button>
              </div>
            </div>
          )}
        </main>
      ) : (
        /* Full-bleed Staged Console Menu */
        <main className="menu-stage" style={stageBgStyle}>
          {onlineState ? (
            /* Online Lobby — Full-bleed 2-column split */
            <div className="split-stage">
              <div className="split-left">
                <div className="kicker">ONLINE PADDOCK</div>
                <div className="huge-code">{onlineState.code}</div>
                <div className="lobby-btn-row">
                  <button
                    className="sec-btn"
                    data-nav="true"
                    data-nav-default={!isOnlineHost ? "true" : undefined}
                    onClick={copyInvite}
                  >
                    {copied ? "INVITE COPIED!" : "COPY INVITE LINK"}
                  </button>
                  <button
                    className="sec-btn ghost"
                    data-nav="true"
                    onClick={leaveEverything}
                  >
                    LEAVE ROOM
                  </button>
                </div>

                <div className="sub-label" style={{ marginTop: 28 }}>
                  DRIVERS ON GRID ({onlineState.players.length}/8)
                </div>
                <div className="roster">
                  {onlineState.players.map((p) => {
                    const liv = CAR_LIVERIES[p.liveryIndex % CAR_LIVERIES.length];
                    return (
                      <div key={p.id} className="roster-row">
                        <span className="tower-bar" style={{ background: liv.body }} />
                        <span className="r-name">
                          {p.name}
                          {p.id === myPlayerId && <span className="r-tag">YOU</span>}
                          {p.isHost && <span className="r-tag host">HOST</span>}
                        </span>
                        <span className="r-stat">
                          {p.connected ? "READY" : "OFFLINE"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="split-right">
                <div className="sub-label">
                  CIRCUIT {!isOnlineHost && "· HOST LOCKED"}
                </div>
                <div className="lobby-tracks">
                  {TRACK_LIST.map((t) => (
                    <button
                      key={t.id}
                      disabled={!isOnlineHost}
                      data-nav={isOnlineHost ? "true" : undefined}
                      className={`circuit-pill theme-${t.theme.id} ${
                        onlineState.trackId === t.id ? "selected" : ""
                      }`}
                      onClick={() =>
                        sendWs({
                          type: "set_config",
                          trackId: t.id,
                          totalLaps: onlineState.totalLaps,
                        })
                      }
                    >
                      <TrackMiniSvg trackId={t.id} color={t.theme.hudAccent} />
                      <strong>{t.name}</strong>
                      <span>{t.theme.label}</span>
                    </button>
                  ))}
                </div>

                <div className="stepper-row" style={{ marginTop: 18 }}>
                  <span className="stepper-label">RACE DISTANCE</span>
                  <div className="stepper-vals">
                    {[3, 5].map((n) => (
                      <button
                        key={n}
                        disabled={!isOnlineHost}
                        data-nav={isOnlineHost ? "true" : undefined}
                        className={`lap-btn ${onlineState.totalLaps === n ? "active" : ""}`}
                        onClick={() =>
                          sendWs({
                            type: "set_config",
                            trackId: onlineState.trackId,
                            totalLaps: n,
                          })
                        }
                      >
                        {n} LAPS
                      </button>
                    ))}
                  </div>
                </div>

                {error && <div className="err-box">{error}</div>}

                {isOnlineHost ? (
                  <button
                    className="cta-btn big"
                    data-nav="true"
                    data-nav-default="true"
                    onClick={() => sendWs({ type: "start_race" })}
                  >
                    START RACE →
                  </button>
                ) : (
                  <div className="wait-box">Waiting for host to drop the flag...</div>
                )}
              </div>
            </div>
          ) : stage === "mode" ? (
            /* STAGE 1: Full-bleed 3-panel illustrated Mode Select */
            <div className="stage-wrap">
              <div className="stage-head">
                <span className="kicker">STEP 01 · SELECT GAME MODE</span>
                <h1>CHOOSE YOUR RACE</h1>
              </div>
              <div className="mode-panels">
                {MODE_CARDS.map((m) => (
                  <button
                    key={m.id}
                    data-nav="true"
                    data-nav-default={selectedMode === m.id ? "true" : undefined}
                    className={`mode-panel ${hoveredMode === m.id ? "focused" : ""}`}
                    style={{
                      backgroundImage: `${m.tint}, url('${m.art}')`,
                      ["--panel-accent" as string]: m.accent,
                    }}
                    onFocus={() => setHoveredMode(m.id)}
                    onMouseEnter={() => setHoveredMode(m.id)}
                    onClick={() => {
                      raceAudio.unlock();
                      setSelectedMode(m.id);
                      setHoveredMode(m.id);
                      setError(null);
                      setStage(m.id === "online" ? "online-join" : "circuit");
                    }}
                  >
                    <span className="mp-kicker">{m.kicker}</span>
                    <div className="mp-bottom">
                      <h2>{m.title}</h2>
                      <p>{m.desc}</p>
                      <span className="mp-meta">{m.meta}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : stage === "circuit" ? (
            /* STAGE 2: Full-bleed 3-world Circuit Select */
            <div className="stage-wrap">
              <div className="stage-head">
                <span className="kicker">
                  STEP 02 · {selectedMode.toUpperCase()} · SELECT CIRCUIT &amp; WORLD
                </span>
                <h1>{activeTrack.name} — {activeTrack.subtitle}</h1>
              </div>
              <div className="circuit-panels">
                {TRACK_LIST.map((t) => {
                  const pb = loadGhost(t.id, totalLaps);
                  return (
                    <button
                      key={t.id}
                      data-nav="true"
                      data-track-id={t.id}
                      data-nav-default={trackId === t.id ? "true" : undefined}
                      className={`circuit-panel theme-${t.theme.id} ${
                        trackId === t.id ? "selected" : ""
                      }`}
                      style={{ ["--panel-accent" as string]: t.theme.hudAccent }}
                      onFocus={() => setTrackId(t.id)}
                      onMouseEnter={() => setTrackId(t.id)}
                      onClick={() => {
                        setTrackId(t.id);
                        setStage("setup");
                      }}
                    >
                      <div className="cp-top">
                        <span>{t.theme.label}</span>
                        <span>{t.country}</span>
                      </div>
                      <TrackMiniSvg trackId={t.id} color={t.theme.hudAccent} />
                      <div className="cp-bottom">
                        <h2>{t.name}</h2>
                        <p>{t.subtitle}</p>
                        <div className="cp-badges">
                          <span>{t.difficulty}</span>
                          {pb && <span>PB {formatTime(pb.timeMs)}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : stage === "setup" ? (
            /* STAGE 3: Full-bleed Race Setup (2-column split) */
            <div className="split-stage">
              <div className="split-left">
                <span className="kicker">
                  STEP 03 · {selectedMode.toUpperCase()} SETUP
                </span>
                <h1 className="setup-title">{activeTrack.name}</h1>
                <p className="setup-sub">
                  {activeTrack.subtitle} · {activeTrack.country}
                </p>
                <div className={`setup-preview theme-${activeTrack.theme.id}`}>
                  <TrackMiniSvg
                    trackId={activeTrack.id}
                    color={activeTrack.theme.hudAccent}
                  />
                  {bestGhost && (
                    <span className="preview-pb">
                      PB GHOST {formatTime(bestGhost.timeMs)}
                    </span>
                  )}
                </div>
              </div>

              <div className="split-right">
                <button
                  className="stepper-row interactive"
                  data-nav="true"
                  data-stepper="laps"
                  onClick={() => setTotalLaps((n) => (n === 3 ? 5 : 3))}
                >
                  <span className="stepper-label">RACE DISTANCE</span>
                  <span className="stepper-value">◀ {totalLaps} LAPS ▶</span>
                </button>

                {selectedMode === "local" && (
                  <>
                    <button
                      className="stepper-row interactive"
                      data-nav="true"
                      data-stepper="players"
                      onClick={() => setLocalCount((n) => (n === 2 ? 3 : 2))}
                    >
                      <span className="stepper-label">LOCAL DRIVERS</span>
                      <span className="stepper-value">◀ {localCount} PLAYERS ▶</span>
                    </button>

                    <div className="binding-list">
                      {Array.from({ length: localCount }, (_, i) => {
                        const kb = KEY_BINDINGS[i];
                        const liv = CAR_LIVERIES[i];
                        return (
                          <div key={i} className="binding-row">
                            <span
                              className="tower-bar"
                              style={{ background: liv.body }}
                            />
                            <input
                              className="name-inline"
                              value={localNames[i]}
                              maxLength={12}
                              tabIndex={isPad ? -1 : 0}
                              onChange={(e) => {
                                const next = [...localNames];
                                next[i] = e.target.value;
                                setLocalNames(next);
                              }}
                            />
                            {gamepadCount > i ? (
                              <span className="pad-chip">XBOX PAD {i + 1}</span>
                            ) : (
                              <>
                                <span className="key-chip">{kb.move}</span>
                                <span className="key-chip boost">{kb.boost}</span>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <button
                  className="stepper-row interactive"
                  data-nav="true"
                  data-stepper="camera"
                  onClick={() => setFollowCam((f) => !f)}
                >
                  <span className="stepper-label">CAMERA ANGLE</span>
                  <span className="stepper-value">
                    ◀ {followCam && selectedMode === "solo" ? "FOLLOW" : "FULL TRACK"} ▶
                  </span>
                </button>

                <button
                  className="cta-btn big"
                  data-nav="true"
                  data-nav-default="true"
                  onClick={handleStartLocal}
                >
                  {selectedMode === "solo"
                    ? "START TIME TRIAL →"
                    : `START ${localCount}P RACE →`}
                </button>
              </div>
            </div>
          ) : (
            /* Online Join / Create Stage */
            <div className="split-stage">
              <div className="split-left">
                <span className="kicker">STEP 02 · ONLINE MULTIPLAYER</span>
                <h1 className="setup-title">GLOBAL GRID</h1>
                <p className="setup-sub">
                  Create a private 4-letter room and share the link, or enter a
                  friend&apos;s code to jump onto the grid. Up to 8 racers live.
                </p>
              </div>
              <div className="split-right">
                <label className="sub-label" htmlFor="driver-name">
                  DRIVER CALLSIGN
                </label>
                <input
                  id="driver-name"
                  className="text-input"
                  data-nav="true"
                  value={driverName}
                  maxLength={16}
                  onChange={(e) => setDriverName(e.target.value)}
                />

                <button
                  className="cta-btn big"
                  data-nav="true"
                  data-nav-default="true"
                  disabled={loading || !driverName.trim()}
                  onClick={handleCreateRoom}
                >
                  {loading ? "CREATING ROOM..." : "CREATE PRIVATE ROOM →"}
                </button>

                <div className="or-line">
                  <span>OR JOIN BY CODE</span>
                </div>

                <div className="join-row">
                  <input
                    className="text-input code-in"
                    data-nav="true"
                    value={joinCodeInput}
                    maxLength={8}
                    placeholder="ABCD"
                    onChange={(e) =>
                      setJoinCodeInput(e.target.value.toUpperCase())
                    }
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        joinCodeInput.trim() &&
                        driverName.trim()
                      ) {
                        connectRoom(joinCodeInput, driverName);
                      }
                    }}
                  />
                  <button
                    className="sec-btn"
                    data-nav="true"
                    disabled={
                      loading || !joinCodeInput.trim() || !driverName.trim()
                    }
                    onClick={() => connectRoom(joinCodeInput, driverName)}
                  >
                    JOIN ROOM
                  </button>
                </div>

                {error && <div className="err-box">{error}</div>}
              </div>
            </div>
          )}

          {/* Bottom console prompt bar */}
          <footer className="prompt-bar">
            {isPad ? (
              <div className="prompts">
                <span><span className="glyph">◀▶</span>NAVIGATE</span>
                <span><span className="glyph">A</span>SELECT</span>
                {!(stage === "mode" && !onlineState) && (
                  <span><span className="glyph">B</span>BACK</span>
                )}
                <span><span className="glyph">☰</span>MENU</span>
                <span><span className="glyph">⧉</span>CONTROLS</span>
              </div>
            ) : (
              <div className="prompts">
                <span><span className="glyph">WASD / ◀▶</span>NAVIGATE</span>
                <span><span className="glyph">ENTER</span>SELECT</span>
                {!(stage === "mode" && !onlineState) && (
                  <span><span className="glyph">ESC</span>BACK</span>
                )}
                <span><span className="glyph">M</span>MENU</span>
              </div>
            )}
          </footer>
        </main>
      )}

      {/* Xbox Menu (☰) Settings & Pause Drawer */}
      {drawer === "settings" && (
        <div className="modal-backdrop" data-nav-scope="modal">
          <div className="drawer-card">
            <div className="drawer-head">
              <div>
                <span className="kicker">
                  ☰ {isRacing ? (isOnlineRacing ? "ONLINE · LIVE" : "PAUSED") : "SYSTEM MENU"}
                </span>
                <h2>{isRacing && !isOnlineRacing ? "RACE PAUSED" : "SETTINGS"}</h2>
              </div>
              <button
                className="sec-btn sm"
                data-nav="true"
                data-nav-default="true"
                onClick={() => setDrawer("none")}
              >
                RESUME
              </button>
            </div>

            <div className="drawer-section">
              <div className="slider-row">
                <span className="stepper-label">SFX VOLUME</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  data-nav="true"
                  value={sfxVol}
                  onChange={(e) => setSfxVol(Number(e.target.value))}
                />
                <span className="mix-pct">{sfxVol}%</span>
              </div>
              <div className="slider-row">
                <span className="stepper-label">MUSIC VOLUME</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  data-nav="true"
                  value={musicVol}
                  onChange={(e) => setMusicVol(Number(e.target.value))}
                />
                <span className="mix-pct">{musicVol}%</span>
              </div>
              {isOnlineRacing && (
                <div className="online-pause-note">
                  Online race stays live while this menu is open (your car coasts with no input).
                </div>
              )}
            </div>

            <div className="drawer-actions">
              {isRacing && !isOnlineRacing && (
                <button
                  className="sec-btn"
                  data-nav="true"
                  onClick={() => {
                    setDrawer("none");
                    setHud(null);
                    setRaceSeed((s) => s + 1);
                  }}
                >
                  RESTART RACE
                </button>
              )}
              {isRacing && (
                <button
                  className="sec-btn"
                  data-nav="true"
                  onClick={() => {
                    setDrawer("none");
                    if (isOnlineRacing && isOnlineHost) {
                      sendWs({ type: "return_lobby" });
                    } else {
                      leaveEverything();
                    }
                  }}
                >
                  EXIT TO MODE SELECT
                </button>
              )}
              <a className="sec-btn danger" data-nav="true" href="/">
                RETURN TO GAMES HUB
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Xbox View (⧉) Controls & Info Sheet */}
      {drawer === "controls" && (
        <div className="modal-backdrop" data-nav-scope="modal">
          <div className="drawer-card">
            <div className="drawer-head">
              <div>
                <span className="kicker">⧉ QUICK REFERENCE</span>
                <h2>CONTROLS</h2>
              </div>
              <button
                className="sec-btn sm"
                data-nav="true"
                data-nav-default="true"
                onClick={() => setDrawer("none")}
              >
                CLOSE
              </button>
            </div>

            <div className="ctrl-grid">
              <div className="ctrl-box">
                <h3>XBOX CONTROLLER</h3>
                <p><strong>Left Stick / D-Pad</strong> — Steer &amp; Menus</p>
                <p><strong>RT / A</strong> — Accelerate</p>
                <p><strong>LT / X</strong> — Brake / Reverse</p>
                <p><strong>B / RB</strong> — Nitro Boost</p>
                <p><strong>Menu (☰)</strong> — Settings &amp; Pause</p>
                <p><strong>View (⧉)</strong> — This Controls Sheet</p>
              </div>
              <div className="ctrl-box">
                <h3>KEYBOARD</h3>
                <p><strong>P1 / Solo</strong> — W A S D + L-Shift</p>
                <p><strong>P2 (Local)</strong> — I J K L + Space</p>
                <p><strong>P3 (Local)</strong> — Arrows + R-Shift</p>
                <p><strong>C</strong> — Toggle Camera</p>
                <p><strong>Esc / M</strong> — Back / Settings</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
