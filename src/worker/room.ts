import { DurableObject } from "cloudflare:workers";
import { TRACK_DEFS } from "../shared/tracks";
import {
  CAR_LIVERIES,
  type NetCarSnapshot,
  type RoomPlayer,
  type RoomState,
  type ServerMessage,
  type TrackId,
} from "../shared/types";

export interface Env {
  RACE_ROOM: DurableObjectNamespace<RaceRoom>;
  ASSETS: Fetcher;
}

interface SocketAttachment {
  playerId: string | null;
}

const MAX_PLAYERS = 8;
const COUNTDOWN_MS = 3200;
const SNAPSHOT_INTERVAL_MS = 50; // 20 Hz

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export class RaceRoom extends DurableObject<Env> {
  private state: RoomState | null = null;
  private roomCode = "RACE";
  /** Server-only secret map: client sessionId -> public playerId. Never broadcast. */
  private sessionToPlayerId: Record<string, string> = {};
  /** High-frequency in-memory car snapshots (never written to SQLite every tick). */
  private snapshots = new Map<string, NetCarSnapshot>();
  private lastBroadcastAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS race_kv (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `);
      this.loadState();
    });
  }

  private loadState(): void {
    const rows = this.ctx.storage.sql
      .exec<{ key: string; value: string }>("SELECT key, value FROM race_kv")
      .toArray();
    for (const row of rows) {
      if (row.key === "state") {
        this.state = JSON.parse(row.value) as RoomState;
        this.roomCode = this.state.code;
      } else if (row.key === "sessions") {
        this.sessionToPlayerId = JSON.parse(row.value) as Record<string, string>;
      }
    }
  }

  private saveState(): void {
    if (!this.state) return;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO race_kv (key, value) VALUES ('state', ?)",
      JSON.stringify(this.state)
    );
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO race_kv (key, value) VALUES ('sessions', ?)",
      JSON.stringify(this.sessionToPlayerId)
    );
  }

  private ensureState(): RoomState {
    if (!this.state) {
      this.state = {
        code: this.roomCode,
        phase: "lobby",
        trackId: "valle",
        totalLaps: 3,
        countdownEndsAt: null,
        raceStartedAt: null,
        players: [],
      };
    }
    return this.state;
  }

  async getSummary(): Promise<{
    exists: boolean;
    code: string | null;
    phase: RoomState["phase"] | null;
    trackId: TrackId | null;
    playerCount: number;
  }> {
    if (!this.state) {
      return {
        exists: false,
        code: null,
        phase: null,
        trackId: null,
        playerCount: 0,
      };
    }
    return {
      exists: true,
      code: this.state.code,
      phase: this.state.phase,
      trackId: this.state.trackId,
      playerCount: this.state.players.length,
    };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    if (code) {
      this.roomCode = code.toUpperCase();
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null } satisfies SocketAttachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string") return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.send(ws, { type: "error", message: "Invalid JSON" });
      return;
    }

    if (!isPlainObject(parsed) || typeof parsed.type !== "string") {
      this.send(ws, { type: "error", message: "Malformed message" });
      return;
    }

    if (parsed.type === "ping") {
      this.send(ws, { type: "pong" });
      return;
    }

    const attachment = (ws.deserializeAttachment() as SocketAttachment | null) ?? {
      playerId: null,
    };

    switch (parsed.type) {
      case "join": {
        if (typeof parsed.sessionId !== "string" || typeof parsed.name !== "string") {
          this.send(ws, { type: "error", message: "Invalid join payload" });
          return;
        }
        const state = this.ensureState();
        this.handleJoin(ws, state, parsed.sessionId, parsed.name);
        break;
      }
      case "set_config": {
        if (!this.state) return;
        if (
          typeof parsed.trackId !== "string" ||
          !Object.prototype.hasOwnProperty.call(TRACK_DEFS, parsed.trackId) ||
          !isFiniteNum(parsed.totalLaps) ||
          !Number.isInteger(parsed.totalLaps)
        ) {
          this.send(ws, { type: "error", message: "Invalid race config" });
          return;
        }
        this.handleSetConfig(
          this.state,
          attachment.playerId,
          parsed.trackId as TrackId,
          Math.max(1, Math.min(10, parsed.totalLaps))
        );
        break;
      }
      case "start_race": {
        if (!this.state) return;
        await this.handleStartRace(this.state, attachment.playerId);
        break;
      }
      case "return_lobby": {
        if (!this.state) return;
        await this.handleReturnLobby(this.state, attachment.playerId);
        break;
      }
      case "car_state": {
        if (!this.state || !attachment.playerId) return;
        this.handleCarState(this.state, attachment.playerId, parsed);
        break;
      }
      default:
        this.send(ws, { type: "error", message: "Unknown message type" });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws);
  }

  async alarm(): Promise<void> {
    const state = this.state;
    if (!state) return;
    if (state.phase === "countdown") {
      state.phase = "racing";
      state.raceStartedAt = Date.now();
      state.countdownEndsAt = null;
      this.saveState();
      this.broadcastState(state);
    }
  }

  private handleJoin(
    ws: WebSocket,
    state: RoomState,
    rawSessionId: string,
    rawName: string
  ): void {
    const sessionId = rawSessionId.trim().slice(0, 64);
    const cleanName = rawName.trim().slice(0, 16) || "Driver";
    if (!sessionId) {
      this.send(ws, { type: "error", message: "Missing session ID" });
      return;
    }

    const mappedId = this.sessionToPlayerId[sessionId];
    const existing = mappedId
      ? state.players.find((p) => p.id === mappedId)
      : undefined;

    if (existing) {
      existing.connected = true;
      if (state.phase === "lobby") {
        existing.name = cleanName;
      }
      if (
        state.phase === "lobby" &&
        !state.players.some((p) => p.isHost && p.connected)
      ) {
        for (const p of state.players) p.isHost = false;
        existing.isHost = true;
      }
      ws.serializeAttachment({ playerId: existing.id } satisfies SocketAttachment);
      this.saveState();
      this.send(ws, {
        type: "welcome",
        playerId: existing.id,
        state,
        serverNow: Date.now(),
      });
      this.broadcastState(state, ws);
      return;
    }

    if (state.players.length < MAX_PLAYERS) {
      const usedLiveries = new Set(state.players.map((p) => p.liveryIndex));
      let liveryIndex = 0;
      for (let i = 0; i < CAR_LIVERIES.length; i++) {
        if (!usedLiveries.has(i)) {
          liveryIndex = i;
          break;
        }
      }

      const hasConnectedHost = state.players.some((p) => p.isHost && p.connected);
      if (!hasConnectedHost) {
        for (const p of state.players) p.isHost = false;
      }

      const publicId = `r-${crypto.randomUUID().slice(0, 8)}`;
      const player: RoomPlayer = {
        id: publicId,
        name: cleanName,
        liveryIndex,
        isHost: !hasConnectedHost,
        connected: true,
        lap: 1,
        progress: 0,
        finished: false,
        finishTimeMs: null,
        bestLapMs: null,
      };
      this.sessionToPlayerId[sessionId] = publicId;
      state.players.push(player);
      ws.serializeAttachment({ playerId: publicId } satisfies SocketAttachment);
      this.saveState();
      this.send(ws, {
        type: "welcome",
        playerId: publicId,
        state,
        serverNow: Date.now(),
      });
      this.broadcastState(state, ws);
      return;
    }

    // Spectator fallback
    const specId = `spectator-${crypto.randomUUID().slice(0, 8)}`;
    ws.serializeAttachment({ playerId: specId } satisfies SocketAttachment);
    this.send(ws, {
      type: "welcome",
      playerId: specId,
      state,
      serverNow: Date.now(),
    });
  }

  private handleDisconnect(ws: WebSocket): void {
    const state = this.state;
    if (!state) return;
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.playerId) return;

    const player = state.players.find((p) => p.id === attachment.playerId);
    if (!player) return;

    const stillOpen = this.ctx.getWebSockets().some((other) => {
      if (other === ws) return false;
      const att = other.deserializeAttachment() as SocketAttachment | null;
      return att?.playerId === player.id;
    });

    if (!stillOpen) {
      player.connected = false;
      if (player.isHost) {
        const nextHost = state.players.find(
          (p) => p.id !== player.id && p.connected
        );
        if (nextHost) {
          player.isHost = false;
          nextHost.isHost = true;
        }
      }
      this.saveState();
      this.broadcastState(state);
    }
  }

  private isHost(state: RoomState, playerId: string | null): boolean {
    if (!playerId) return false;
    return state.players.some((p) => p.id === playerId && p.isHost);
  }

  private handleSetConfig(
    state: RoomState,
    playerId: string | null,
    trackId: TrackId,
    totalLaps: number
  ): void {
    if (state.phase !== "lobby" || !this.isHost(state, playerId)) return;
    state.trackId = trackId;
    state.totalLaps = totalLaps;
    this.saveState();
    this.broadcastState(state);
  }

  private async handleStartRace(
    state: RoomState,
    playerId: string | null
  ): Promise<void> {
    if (
      (state.phase !== "lobby" && state.phase !== "finished") ||
      !this.isHost(state, playerId)
    ) {
      return;
    }

    const now = Date.now();
    state.phase = "countdown";
    state.countdownEndsAt = now + COUNTDOWN_MS;
    state.raceStartedAt = null;
    this.snapshots.clear();
    for (const p of state.players) {
      p.lap = 1;
      p.progress = 0;
      p.finished = false;
      p.finishTimeMs = null;
      p.bestLapMs = null;
    }
    this.saveState();
    await this.ctx.storage.setAlarm(state.countdownEndsAt);
    this.broadcastState(state);
  }

  private async handleReturnLobby(
    state: RoomState,
    playerId: string | null
  ): Promise<void> {
    if (!this.isHost(state, playerId)) return;
    state.phase = "lobby";
    state.countdownEndsAt = null;
    state.raceStartedAt = null;
    this.snapshots.clear();
    this.saveState();
    await this.ctx.storage.deleteAlarm();
    this.broadcastState(state);
  }

  private handleCarState(
    state: RoomState,
    playerId: string,
    msg: Record<string, unknown>
  ): void {
    if (state.phase !== "racing" && state.phase !== "countdown") return;
    const player = state.players.find((p) => p.id === playerId);
    if (!player) return;

    if (
      !isFiniteNum(msg.x) ||
      !isFiniteNum(msg.y) ||
      !isFiniteNum(msg.angle) ||
      !isFiniteNum(msg.speed) ||
      !isFiniteNum(msg.lap) ||
      !isFiniteNum(msg.progress)
    ) {
      return;
    }

    const snap: NetCarSnapshot = {
      id: playerId,
      x: Math.max(0, Math.min(2000, msg.x)),
      y: Math.max(0, Math.min(1200, msg.y)),
      angle: msg.angle,
      speed: Math.max(0, Math.min(1200, msg.speed)),
      isDrifting: Boolean(msg.isDrifting),
      isBoosting: Boolean(msg.isBoosting),
      isBraking: Boolean(msg.isBraking),
      lap: Math.max(1, Math.min(state.totalLaps + 1, Math.round(msg.lap))),
      progress: msg.progress,
      finished: Boolean(msg.finished),
      finishTimeMs: isFiniteNum(msg.finishTimeMs)
        ? Math.max(0, Math.round(msg.finishTimeMs))
        : null,
      bestLapMs: isFiniteNum(msg.bestLapMs)
        ? Math.max(0, Math.round(msg.bestLapMs))
        : null,
    };

    this.snapshots.set(playerId, snap);
    player.lap = snap.lap;
    player.progress = snap.progress;
    if (snap.bestLapMs !== null) {
      player.bestLapMs =
        player.bestLapMs === null
          ? snap.bestLapMs
          : Math.min(player.bestLapMs, snap.bestLapMs);
    }

    let finishTransition = false;
    if (snap.finished && !player.finished && state.phase === "racing") {
      player.finished = true;
      // Sanity-anchor finish time to server race clock to prevent trivial 0ms spoofing
      const serverElapsed = state.raceStartedAt
        ? Date.now() - state.raceStartedAt
        : snap.finishTimeMs ?? 0;
      player.finishTimeMs =
        snap.finishTimeMs !== null
          ? Math.max(snap.finishTimeMs, Math.max(0, serverElapsed - 1500))
          : serverElapsed;
      finishTransition = true;

      const allConnectedDone = state.players
        .filter((p) => p.connected)
        .every((p) => p.finished);
      if (allConnectedDone) {
        state.phase = "finished";
      }
      this.saveState();
      this.broadcastState(state);
    }

    const now = Date.now();
    if (finishTransition || now - this.lastBroadcastAt >= SNAPSHOT_INTERVAL_MS) {
      this.lastBroadcastAt = now;
      const payload = JSON.stringify({
        type: "snapshots",
        cars: Array.from(this.snapshots.values()),
        serverNow: now,
      } satisfies ServerMessage);

      for (const socket of this.ctx.getWebSockets()) {
        try {
          socket.send(payload);
        } catch {
          // Ignore closed sockets
        }
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore closed sockets
    }
  }

  private broadcastState(state: RoomState, exclude?: WebSocket): void {
    const payload = JSON.stringify({
      type: "state",
      state,
      serverNow: Date.now(),
    } satisfies ServerMessage);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === exclude) continue;
      try {
        socket.send(payload);
      } catch {
        // Ignore closed sockets
      }
    }
  }
}
