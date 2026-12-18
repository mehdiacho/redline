export type TrackId = "valle" | "touge" | "gp01";

export type VisualThemeId = "rally" | "midnight" | "pitwall";

export type GameMode = "solo" | "local" | "online";

export interface Vec2 {
  x: number;
  y: number;
}

export interface BoostPad {
  /** Index along the sampled centerline */
  sampleIndex: number;
  x: number;
  y: number;
  angle: number;
}

export interface TrackTheme {
  id: VisualThemeId;
  label: string;
  bg: string;
  bgAccent: string;
  asphalt: string;
  asphaltEdge: string;
  shoulder: string;
  kerbA: string;
  kerbB: string;
  centerLine: string;
  skidColor: string;
  smokeColor: string;
  hudBg: string;
  hudText: string;
  hudAccent: string;
  isNight: boolean;
  showTelemetry: boolean;
}

export interface TrackDef {
  id: TrackId;
  name: string;
  subtitle: string;
  country: string;
  difficulty: string;
  theme: TrackTheme;
  width: number;
  controlPoints: Vec2[];
  boostRatios: number[];
  /** Number of checkpoints (including start/finish at 0) */
  checkpointCount: number;
}

export interface TrackSample {
  x: number;
  y: number;
  tx: number; // unit tangent
  ty: number;
  nx: number; // unit normal
  ny: number;
  angle: number;
  dist: number; // cumulative arc length
}

export interface BuiltTrack {
  def: TrackDef;
  worldWidth: number;
  worldHeight: number;
  samples: TrackSample[];
  totalLength: number;
  checkpoints: Array<{
    index: number;
    sampleIndex: number;
    x: number;
    y: number;
    angle: number;
    nx: number;
    ny: number;
  }>;
  boostPads: BoostPad[];
}

export interface CarLivery {
  id: string;
  name: string;
  body: string;
  stripe: string;
  accent: string;
  number: string;
}

export const CAR_LIVERIES: readonly CarLivery[] = [
  { id: "rosso", name: "Rosso 01", body: "#E63946", stripe: "#FFFFFF", accent: "#FFB703", number: "01" },
  { id: "gulf", name: "Gulf 07", body: "#4CC9F0", stripe: "#F77F00", accent: "#FFFFFF", number: "07" },
  { id: "british", name: "Emerald 14", body: "#2A9D8F", stripe: "#F4F1DE", accent: "#E9C46A", number: "14" },
  { id: "ochre", name: "Solar 22", body: "#F4A261", stripe: "#1D3557", accent: "#FFFFFF", number: "22" },
  { id: "cobalt", name: "Cobalt 44", body: "#3A86FF", stripe: "#FFBE0B", accent: "#FFFFFF", number: "44" },
  { id: "plum", name: "Viper 66", body: "#9B5DE5", stripe: "#F15BB5", accent: "#FFFFFF", number: "66" },
  { id: "ivory", name: "Martini 77", body: "#F8F9FA", stripe: "#D62828", accent: "#003049", number: "77" },
  { id: "lime", name: "Acid 99", body: "#8AC926", stripe: "#111111", accent: "#FFFFFF", number: "99" },
] as const;

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1
  boost: boolean;
}

export interface CarState {
  id: string;
  name: string;
  liveryIndex: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVel: number;
  speed: number;
  boost: number; // 0..100
  isBoosting: boolean;
  isDrifting: boolean;
  isBraking: boolean;
  onTrack: boolean;
  lap: number; // 1-based current lap
  nextCheckpoint: number; // 1..checkpointCount-1, then 0 (finish line)
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
  lapStartMs: number;
  /** Progress metric for live standings: lap * totalLength + distAlongTrack */
  progress: number;
  boostPadCooldown: number;
}

export interface GhostFrame {
  t: number; // ms since race start
  x: number;
  y: number;
  a: number; // angle
}

export interface GhostRecording {
  trackId: TrackId;
  totalLaps: number;
  timeMs: number;
  frames: GhostFrame[];
}

export interface NetCarSnapshot {
  id: string;
  x: number;
  y: number;
  angle: number;
  speed: number;
  isDrifting: boolean;
  isBoosting: boolean;
  isBraking: boolean;
  lap: number;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export interface RoomPlayer {
  id: string;
  name: string;
  liveryIndex: number;
  isHost: boolean;
  connected: boolean;
  lap: number;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export type RacePhase = "lobby" | "countdown" | "racing" | "finished";

export interface RoomState {
  code: string;
  phase: RacePhase;
  trackId: TrackId;
  totalLaps: number;
  countdownEndsAt: number | null;
  raceStartedAt: number | null;
  players: RoomPlayer[];
}

export type ClientMessage =
  | { type: "join"; sessionId: string; name: string }
  | { type: "set_config"; trackId: TrackId; totalLaps: number }
  | { type: "start_race" }
  | { type: "return_lobby" }
  | {
      type: "car_state";
      x: number;
      y: number;
      angle: number;
      speed: number;
      isDrifting: boolean;
      isBoosting: boolean;
      isBraking: boolean;
      lap: number;
      progress: number;
      finished: boolean;
      finishTimeMs: number | null;
      bestLapMs: number | null;
    }
  | { type: "ping" };

export type ServerMessage =
  | { type: "welcome"; playerId: string; state: RoomState; serverNow: number }
  | { type: "state"; state: RoomState; serverNow: number }
  | { type: "snapshots"; cars: NetCarSnapshot[]; serverNow: number }
  | { type: "error"; message: string }
  | { type: "pong" };
