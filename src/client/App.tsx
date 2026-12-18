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
        stroke={color}
        strokeWidth="56"
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity="0.92"
      />
    </svg>
  );
}

export function App() {
  const [selectedMode, setSelectedMode] = useState<GameMode>(() =>
    getRoomFromUrl() ? "online" : "solo"
  );
  const [trackId, setTrackId] = useState<TrackId>("valle");
  const [totalLaps, setTotalLaps] = useState<number>(3);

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

  // Audio mixer (50% = baseline, 100% = ~2.4x louder)
  const [sfxVol, setSfxVol] = useState<number>(() => {
    const n = Number(safeGet("redline-sfx-vol"));
    return Number.isFinite(n) && safeGet("redline-sfx-vol") !== null ? n : 50;
  });
  const [musicVol, setMusicVol] = useState<number>(() => {
    const n = Number(safeGet("redline-music-vol"));
    return Number.isFinite(n) && safeGet("redline-music-vol") !== null ? n : 50;
  });
  const [mixerOpen, setMixerOpen] = useState(false);

  // Ghost PB cache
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

  // Attach keyboard + gamepad listeners
  useEffect(() => {
    const mgr = inputRef.current;
    mgr.attach();

    const updatePads = () => setGamepadCount(getConnectedGamepadCount());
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

  const leaveEverything = () => {
    wsRef.current?.close();
    wsRef.current = null;
    setRoomCode(null);
    setOnlineState(null);
    setMyPlayerId(null);
    setInLocalRace(false);
    setHud(null);
    setError(null);
    setRoomInUrl(null);
    raceAudio.updateTelemetry(false, 0, false, false);
  };

  const handleStartLocal = () => {
    raceAudio.unlock();
    safeSet("redline-name", localNames[0] || "P1");
    setError(null);
    setHud(null);
    setRaceSeed((s) => s + 1);
    setInLocalRace(true);
  };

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

  const activeTrackId: TrackId = isOnlineRacing && onlineState
    ? onlineState.trackId
    : onlineState
    ? onlineState.trackId
    : trackId;
  const activeTrack = TRACK_DEFS[activeTrackId];
  const activeTotalLaps =
    onlineState && (isOnlineRacing || selectedMode === "online")
      ? onlineState.totalLaps
      : totalLaps;

  const localDrivers: LocalDriverConfig[] = useMemo(() => {
    if (isOnlineRacing && onlineState && myPlayerId) {
      const me = onlineState.players.find((p) => p.id === myPlayerId);
      if (!me) return []; // spectator
      return [{ id: me.id, name: me.name, liveryIndex: me.liveryIndex }];
    }
    if (selectedMode === "local") {
      return Array.from({ length: localCount }, (_, i) => ({
        id: `local-${i}`,
        name: localNames[i]?.trim() || `P${i + 1}`,
        liveryIndex: i,
      }));
    }
    return [
      {
        id: "solo-0",
        name: driverName.trim() || "Driver",
        liveryIndex: 0,
      },
    ];
  }, [isOnlineRacing, onlineState, myPlayerId, selectedMode, localCount, localNames, driverName]);

  const onlineMe = onlineState?.players.find((p) => p.id === myPlayerId) ?? null;
  const isOnlineHost = Boolean(onlineMe?.isHost);

  // Switch music soundtrack seamlessly between Lobby lounge and high-energy Race track
  useEffect(() => {
    const isActivelyRacing = Boolean(
      (inLocalRace && !hud?.allFinished) ||
        (onlineState &&
          (onlineState.phase === "countdown" || onlineState.phase === "racing"))
    );
    raceAudio.setMusicTrack(isActivelyRacing ? "race" : "lobby");
  }, [inLocalRace, hud?.allFinished, onlineState]);

  // Enable keyboard (WASD/Arrows) + Xbox controller (D-Pad/Stick/A/B/Start) menu navigation
  const menuNavEnabled = Boolean(
    !isRacing || hud?.allFinished || mixerOpen
  );

  const handleMenuBack = useCallback(() => {
    if (mixerOpen) {
      setMixerOpen(false);
      return;
    }
    if (hud?.allFinished) {
      if (isOnlineRacing && isOnlineHost) {
        sendWs({ type: "return_lobby" });
      } else if (!isOnlineRacing) {
        setInLocalRace(false);
        setHud(null);
      }
      return;
    }
    if (onlineState) {
      leaveEverything();
    }
  }, [mixerOpen, hud?.allFinished, isOnlineRacing, isOnlineHost, onlineState, sendWs]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleMenuStart = useCallback(() => {
    if (hud?.allFinished) {
      if (!isOnlineRacing) {
        setHud(null);
        setRaceSeed((s) => s + 1);
      } else if (isOnlineHost) {
        sendWs({ type: "start_race" });
      }
      return;
    }
    if (!isRacing && onlineState && isOnlineHost) {
      sendWs({ type: "start_race" });
      return;
    }
    if (!isRacing && !onlineState && selectedMode !== "online") {
      handleStartLocal();
    }
  }, [hud?.allFinished, isOnlineRacing, isOnlineHost, isRacing, onlineState, selectedMode, sendWs]); // eslint-disable-line react-hooks/exhaustive-deps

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
    onMove: onNavMove,
    onConfirm: onNavConfirm,
    onBack: handleMenuBack,
    onStart: handleMenuStart,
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

  return (
    <div
      className={`app-shell ${isRacing ? "in-race" : ""}`}
      style={{ ["--accent" as string]: activeTrack.theme.hudAccent }}
    >
      <header className="topbar">
        <div className="topbar-left">
          <a className="hub-link" href="/">
            ← HUB
          </a>
          <button className="brand-btn" onClick={leaveEverything}>
            <span className="brand-slash" />
            <span className="brand-title">REDLINE</span>
          </button>
        </div>

        <div className="topbar-right">
          {gamepadCount > 0 && (
            <span className="pad-pill" title="Xbox / Gamepad detected">
              PAD ×{gamepadCount}
            </span>
          )}
          {onlineState && (
            <span className={`room-pill ${connected ? "on" : "off"}`}>
              {connected ? onlineState.code : "SYNC"}
            </span>
          )}
          <button
            className={`util-btn ${mixerOpen ? "active" : ""}`}
            onClick={() => {
              raceAudio.unlock();
              setMixerOpen((o) => !o);
            }}
          >
            VOL {sfxVol === 0 && musicVol === 0 ? "OFF" : `${Math.max(sfxVol, musicVol)}%`}
          </button>
        </div>
      </header>

      {mixerOpen && (
        <div className="mixer-bar">
          <div className="mixer-row">
            <button
              className="mix-lbl"
              onClick={() => setSfxVol(sfxVol > 0 ? 0 : 50)}
            >
              SFX
            </button>
            <button
              className="mix-step"
              onClick={() => setSfxVol(Math.max(0, sfxVol - 10))}
            >
              −
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={10}
              value={sfxVol}
              onChange={(e) => setSfxVol(Number(e.target.value))}
            />
            <button
              className="mix-step"
              onClick={() => setSfxVol(Math.min(100, sfxVol + 10))}
            >
              +
            </button>
            <span className="mix-pct">{sfxVol}%</span>
          </div>
          <div className="mixer-row">
            <button
              className="mix-lbl"
              onClick={() => setMusicVol(musicVol > 0 ? 0 : 50)}
            >
              BGM
            </button>
            <button
              className="mix-step"
              onClick={() => setMusicVol(Math.max(0, musicVol - 10))}
            >
              −
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={10}
              value={musicVol}
              onChange={(e) => setMusicVol(Number(e.target.value))}
            />
            <button
              className="mix-step"
              onClick={() => setMusicVol(Math.min(100, musicVol + 10))}
            >
              +
            </button>
            <span className="mix-pct">{musicVol}%</span>
          </div>
        </div>
      )}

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
            inputRef={inputRef}
            bestGhost={bestGhost}
            onSaveGhost={handleSaveGhost}
            onSendCarState={handleSendCarState}
            onHudUpdate={setHud}
          />

          {/* Top-left standings tower */}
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
                    <span
                      className="tower-bar"
                      style={{ background: liv.body }}
                    />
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

          {/* Top-center race clock */}
          {hud && (
            <div className="hud-clock">{formatTime(hud.elapsedMs)}</div>
          )}

          {/* Top-right race controls */}
          <div className="hud-actions">
            {localDrivers.length === 1 && (
              <button
                className="hud-btn"
                onClick={() => setFollowCam((f) => !f)}
                title="Toggle camera (C)"
              >
                {followCam ? "CAM: FOLLOW" : "CAM: FULL"}
              </button>
            )}
            {!isOnlineRacing ? (
              <button
                className="hud-btn"
                onClick={() => {
                  setHud(null);
                  setRaceSeed((s) => s + 1);
                }}
              >
                RESTART
              </button>
            ) : isOnlineHost ? (
              <button
                className="hud-btn"
                onClick={() => sendWs({ type: "return_lobby" })}
              >
                LOBBY
              </button>
            ) : null}
            <button className="hud-btn ghost" onClick={leaveEverything}>
              EXIT
            </button>
          </div>

          {/* Starting lights countdown */}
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

          {/* Finish podium overlay */}
          {hud && hud.allFinished && (
            <div className="finish-overlay">
              <div className="finish-card">
                <div className="finish-kicker">
                  {activeTrack.name} · CHECKERED FLAG
                </div>
                <h2 className="finish-title">
                  {hud.cars[0]?.name} WINS
                </h2>
                {hud.newPersonalBest && (
                  <div className="pb-badge">NEW PERSONAL BEST · GHOST SAVED</div>
                )}
                <div className="finish-list">
                  {hud.cars.map((c, i) => {
                    const liv = CAR_LIVERIES[c.liveryIndex % CAR_LIVERIES.length];
                    return (
                      <div key={c.id} className="finish-row">
                        <span className="f-pos">P{i + 1}</span>
                        <span
                          className="tower-bar"
                          style={{ background: liv.body }}
                        />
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
                      onClick={() => sendWs({ type: "start_race" })}
                    >
                      RACE AGAIN
                    </button>
                  ) : (
                    <span className="wait-note">Waiting for host...</span>
                  )}
                  <button
                    className="sec-btn"
                    onClick={() => {
                      if (isOnlineRacing && isOnlineHost) {
                        sendWs({ type: "return_lobby" });
                      } else {
                        leaveEverything();
                      }
                    }}
                  >
                    PADDOCK
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom-center speed & boost gauges */}
          {localHudCars.length > 0 && (
            <div className="gauge-dock">
              {localHudCars.map((c) => {
                const liv = CAR_LIVERIES[c.liveryIndex % CAR_LIVERIES.length];
                return (
                  <div key={c.id} className="gauge-pod">
                    <div className="gauge-top">
                      <span
                        className="gauge-dot"
                        style={{ background: liv.body }}
                      />
                      <span className="gauge-name">{c.name}</span>
                      <span className="gauge-spd">
                        {String(c.speedKmh).padStart(3, "0")} <small>KM/H</small>
                      </span>
                    </div>
                    <div className="boost-track">
                      <div
                        className="boost-fill"
                        style={{ width: `${c.boost}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Mobile touch controls */}
          {isTouchDevice && localDrivers.length === 1 && !hud?.allFinished && (
            <div className="touch-layer">
              <div className="touch-group">
                <button
                  className="touch-btn"
                  onPointerDown={() => setTouch({ left: true })}
                  onPointerUp={() => setTouch({ left: false })}
                  onPointerLeave={() => setTouch({ left: false })}
                  onPointerCancel={() => setTouch({ left: false })}
                  aria-label="Steer left"
                >
                  ◀
                </button>
                <button
                  className="touch-btn"
                  onPointerDown={() => setTouch({ right: true })}
                  onPointerUp={() => setTouch({ right: false })}
                  onPointerLeave={() => setTouch({ right: false })}
                  onPointerCancel={() => setTouch({ right: false })}
                  aria-label="Steer right"
                >
                  ▶
                </button>
              </div>
              <div className="touch-group">
                <button
                  className="touch-btn brake"
                  onPointerDown={() => setTouch({ brake: true })}
                  onPointerUp={() => setTouch({ brake: false })}
                  onPointerLeave={() => setTouch({ brake: false })}
                  onPointerCancel={() => setTouch({ brake: false })}
                >
                  BRK
                </button>
                <button
                  className="touch-btn boost"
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
      ) : onlineState ? (
        /* Online Lobby */
        <main className="paddock">
          <div className="paddock-card">
            <div className="lobby-head">
              <div>
                <div className="kicker">ONLINE PADDOCK</div>
                <div className="code-big">{onlineState.code}</div>
              </div>
              <div className="lobby-head-btns">
                <button className="sec-btn sm" onClick={copyInvite}>
                  {copied ? "COPIED!" : "COPY LINK"}
                </button>
                <button className="sec-btn sm" onClick={leaveEverything}>
                  LEAVE
                </button>
              </div>
            </div>

            <div className="sub-label">
              DRIVERS ({onlineState.players.length}/8)
            </div>
            <div className="roster">
              {onlineState.players.map((p) => {
                const liv = CAR_LIVERIES[p.liveryIndex % CAR_LIVERIES.length];
                return (
                  <div key={p.id} className="roster-row">
                    <span
                      className="tower-bar"
                      style={{ background: liv.body }}
                    />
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

            <div className="sub-label" style={{ marginTop: 18 }}>
              CIRCUIT &amp; VISUAL WORLD {!isOnlineHost && "· HOST LOCKED"}
            </div>
            <div className="track-grid">
              {TRACK_LIST.map((t) => (
                <button
                  key={t.id}
                  disabled={!isOnlineHost}
                  className={`track-card theme-${t.theme.id} ${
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
                  <div className="tc-top">
                    <span>{t.theme.label}</span>
                    <span>{t.difficulty}</span>
                  </div>
                  <TrackMiniSvg trackId={t.id} color={t.theme.hudAccent} />
                  <div className="tc-name">{t.name}</div>
                  <div className="tc-sub">{t.subtitle}</div>
                </button>
              ))}
            </div>

            <div className="lap-row">
              <span className="sub-label" style={{ margin: 0 }}>
                RACE DISTANCE
              </span>
              <div className="lap-btns">
                {[3, 5].map((n) => (
                  <button
                    key={n}
                    disabled={!isOnlineHost}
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
                className="cta-btn full"
                onClick={() => sendWs({ type: "start_race" })}
              >
                START RACE
              </button>
            ) : (
              <div className="wait-box">Waiting for host to drop the flag...</div>
            )}
          </div>
        </main>
      ) : (
        /* Home Paddock */
        <main className="paddock">
          <div className="hero">
            <div className="kicker">TIER 01 · TOP-DOWN DRIFT RACER</div>
            <h1>REDLINE</h1>
            <p>
              Three visual worlds. Drift to charge nitro, race your personal-best
              ghost, battle up to 3 players on one keyboard or Xbox controllers,
              or host an online room for up to 8.
            </p>
          </div>

          {/* Mode tabs */}
          <div className="mode-tabs">
            {(
              [
                ["solo", "SOLO", "Time Trial + Ghost"],
                ["local", "LOCAL 1–3P", "Same PC / Pads"],
                ["online", "ONLINE", "2–8P Room Code"],
              ] as const
            ).map(([id, label, sub]) => (
              <button
                key={id}
                className={`mode-tab ${selectedMode === id ? "active" : ""}`}
                onClick={() => setSelectedMode(id)}
              >
                <strong>{label}</strong>
                <span>{sub}</span>
              </button>
            ))}
          </div>

          <div className="paddock-card">
            {selectedMode !== "online" ? (
              <>
                <div className="sub-label">SELECT CIRCUIT &amp; VISUAL MODE</div>
                <div className="track-grid">
                  {TRACK_LIST.map((t) => {
                    const pb = loadGhost(t.id, totalLaps);
                    return (
                      <button
                        key={t.id}
                        className={`track-card theme-${t.theme.id} ${
                          trackId === t.id ? "selected" : ""
                        }`}
                        onClick={() => setTrackId(t.id)}
                      >
                        <div className="tc-top">
                          <span>{t.theme.label}</span>
                          <span>{t.country}</span>
                        </div>
                        <TrackMiniSvg trackId={t.id} color={t.theme.hudAccent} />
                        <div className="tc-name">{t.name}</div>
                        <div className="tc-sub">{t.subtitle}</div>
                        {pb && (
                          <div className="tc-pb">PB {formatTime(pb.timeMs)}</div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="lap-row">
                  <span className="sub-label" style={{ margin: 0 }}>
                    RACE DISTANCE
                  </span>
                  <div className="lap-btns">
                    {[3, 5].map((n) => (
                      <button
                        key={n}
                        className={`lap-btn ${totalLaps === n ? "active" : ""}`}
                        onClick={() => setTotalLaps(n)}
                      >
                        {n} LAPS
                      </button>
                    ))}
                  </div>
                </div>

                {selectedMode === "local" && (
                  <div className="local-setup">
                    <div className="lap-row" style={{ marginTop: 0 }}>
                      <span className="sub-label" style={{ margin: 0 }}>
                        LOCAL DRIVERS
                      </span>
                      <div className="lap-btns">
                        {([2, 3] as const).map((n) => (
                          <button
                            key={n}
                            className={`lap-btn ${localCount === n ? "active" : ""}`}
                            onClick={() => setLocalCount(n)}
                          >
                            {n} PLAYERS
                          </button>
                        ))}
                      </div>
                    </div>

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
                              onChange={(e) => {
                                const next = [...localNames];
                                next[i] = e.target.value;
                                setLocalNames(next);
                              }}
                            />
                            <span className="key-chip">{kb.move}</span>
                            <span className="key-chip boost">{kb.boost}</span>
                            {gamepadCount > i && (
                              <span className="pad-chip">PAD {i + 1}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button className="cta-btn full" onClick={handleStartLocal}>
                  {selectedMode === "solo"
                    ? `LAUNCH ${activeTrack.name} TIME TRIAL`
                    : `START ${localCount}P LOCAL RACE`}
                </button>
              </>
            ) : (
              <>
                <label className="sub-label" htmlFor="driver-name">
                  DRIVER NAME
                </label>
                <input
                  id="driver-name"
                  className="text-input"
                  value={driverName}
                  maxLength={16}
                  placeholder="Enter driver name"
                  onChange={(e) => setDriverName(e.target.value)}
                />
                <button
                  className="cta-btn full"
                  disabled={loading || !driverName.trim()}
                  onClick={handleCreateRoom}
                >
                  {loading ? "CREATING ROOM..." : "CREATE ONLINE ROOM"}
                </button>
                <div className="or-line">
                  <span>OR JOIN WITH CODE</span>
                </div>
                <div className="join-row">
                  <input
                    className="text-input code-in"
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
                    disabled={
                      loading || !joinCodeInput.trim() || !driverName.trim()
                    }
                    onClick={() => connectRoom(joinCodeInput, driverName)}
                  >
                    JOIN
                  </button>
                </div>
                {error && <div className="err-box">{error}</div>}
              </>
            )}
          </div>

          <div className="controls-strip">
            <span>
              <strong>MENUS:</strong> WASD / Arrows + Enter · Esc = Back · Xbox D-Pad/Stick + A/B/Start
            </span>
            <span>
              <strong>SOLO / ONLINE:</strong> WASD or Arrows · Shift/Space = Nitro · C = Camera
            </span>
            <span>
              <strong>XBOX CONTROLLER:</strong> Stick = Steer · RT/A = Gas · LT/X = Brake · B/RB = Nitro
            </span>
          </div>
        </main>
      )}
    </div>
  );
}
