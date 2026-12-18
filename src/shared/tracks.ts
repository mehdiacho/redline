import type { BuiltTrack, TrackDef, TrackId, TrackSample, Vec2 } from "./types";

export const WORLD_WIDTH = 1600;
export const WORLD_HEIGHT = 960;

export const TRACK_DEFS: Record<TrackId, TrackDef> = {
  valle: {
    id: "valle",
    name: "VALLE",
    subtitle: "Vintage Rally Diorama",
    country: "ITA · 1974",
    difficulty: "FLOW",
    width: 118,
    checkpointCount: 4,
    boostRatios: [0.08, 0.56],
    theme: {
      id: "rally",
      label: "RALLY",
      bg: "#C9C09E",
      bgAccent: "#B6AC87",
      asphalt: "#42403C",
      asphaltEdge: "#2F2D2A",
      shoulder: "#D89A6A",
      kerbA: "#D94E34",
      kerbB: "#F5EFE2",
      centerLine: "rgba(245, 239, 226, 0.35)",
      skidColor: "rgba(28, 24, 20, 0.34)",
      smokeColor: "rgba(232, 208, 175, 0.55)",
      hudBg: "rgba(245, 239, 226, 0.92)",
      hudText: "#231F1B",
      hudAccent: "#D94E34",
      isNight: false,
      showTelemetry: false,
    },
    controlPoints: [
      { x: 420, y: 780 },
      { x: 960, y: 790 },
      { x: 1340, y: 720 },
      { x: 1380, y: 470 },
      { x: 1170, y: 310 },
      { x: 1290, y: 165 },
      { x: 980, y: 150 },
      { x: 760, y: 290 },
      { x: 520, y: 175 },
      { x: 240, y: 245 },
      { x: 220, y: 540 },
    ],
  },
  touge: {
    id: "touge",
    name: "TOUGE",
    subtitle: "Midnight Mountain Pass",
    country: "JPN · 02:14",
    difficulty: "DRIFT",
    width: 108,
    checkpointCount: 4,
    boostRatios: [0.12, 0.44, 0.78],
    theme: {
      id: "midnight",
      label: "MIDNIGHT",
      bg: "#0F131A",
      bgAccent: "#161C26",
      asphalt: "#1F242E",
      asphaltEdge: "#12151C",
      shoulder: "#2B3240",
      kerbA: "#F59E0B",
      kerbB: "#E5E7EB",
      centerLine: "rgba(251, 191, 36, 0.42)",
      skidColor: "rgba(6, 8, 12, 0.55)",
      smokeColor: "rgba(226, 232, 240, 0.5)",
      hudBg: "rgba(15, 19, 26, 0.88)",
      hudText: "#F8FAFC",
      hudAccent: "#F59E0B",
      isNight: true,
      showTelemetry: false,
    },
    controlPoints: [
      { x: 340, y: 800 },
      { x: 860, y: 805 },
      { x: 1320, y: 765 },
      { x: 1390, y: 550 },
      { x: 1080, y: 500 },
      { x: 1040, y: 340 },
      { x: 1360, y: 240 },
      { x: 1120, y: 135 },
      { x: 740, y: 210 },
      { x: 460, y: 145 },
      { x: 205, y: 270 },
      { x: 370, y: 470 },
      { x: 200, y: 635 },
    ],
  },
  gp01: {
    id: "gp01",
    name: "GP-01",
    subtitle: "Pit-Wall Broadcast Circuit",
    country: "MCO · TELEMETRY",
    difficulty: "FAST",
    width: 122,
    checkpointCount: 4,
    boostRatios: [0.07, 0.34, 0.68],
    theme: {
      id: "pitwall",
      label: "PIT-WALL",
      bg: "#1A2220",
      bgAccent: "#212B28",
      asphalt: "#2C2E33",
      asphaltEdge: "#1A1B1E",
      shoulder: "#3B4248",
      kerbA: "#EF233C",
      kerbB: "#FFFFFF",
      centerLine: "rgba(255, 255, 255, 0.22)",
      skidColor: "rgba(12, 12, 14, 0.45)",
      smokeColor: "rgba(241, 245, 249, 0.45)",
      hudBg: "rgba(16, 18, 22, 0.92)",
      hudText: "#FFFFFF",
      hudAccent: "#EF233C",
      isNight: false,
      showTelemetry: true,
    },
    controlPoints: [
      { x: 380, y: 790 },
      { x: 1080, y: 790 },
      { x: 1380, y: 700 },
      { x: 1380, y: 310 },
      { x: 1180, y: 165 },
      { x: 860, y: 185 },
      { x: 760, y: 390 },
      { x: 580, y: 400 },
      { x: 500, y: 185 },
      { x: 240, y: 215 },
      { x: 215, y: 615 },
    ],
  },
};

export const TRACK_LIST: TrackDef[] = [
  TRACK_DEFS.valle,
  TRACK_DEFS.touge,
  TRACK_DEFS.gp01,
];

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

const trackCache = new Map<TrackId, BuiltTrack>();

export function getBuiltTrack(id: TrackId): BuiltTrack {
  const cached = trackCache.get(id);
  if (cached) return cached;

  const def = TRACK_DEFS[id];
  const pts = def.controlPoints;
  const n = pts.length;
  const stepsPerSeg = 26;
  const raw: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let s = 0; s < stepsPerSeg; s++) {
      raw.push(catmullRom(p0, p1, p2, p3, s / stepsPerSeg));
    }
  }

  const samples: TrackSample[] = [];
  let totalLength = 0;
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[(i - 1 + raw.length) % raw.length];
    const cur = raw[i];
    const next = raw[(i + 1) % raw.length];
    if (i > 0) {
      totalLength += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    }
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;
    samples.push({
      x: cur.x,
      y: cur.y,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      angle: Math.atan2(ty, tx),
      dist: totalLength,
    });
  }

  // Close loop length
  totalLength += Math.hypot(
    raw[0].x - raw[raw.length - 1].x,
    raw[0].y - raw[raw.length - 1].y
  );

  // Evenly spaced checkpoints along arc length
  const checkpoints = Array.from({ length: def.checkpointCount }, (_, idx) => {
    const targetDist = (idx / def.checkpointCount) * totalLength;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const diff = Math.abs(samples[i].dist - targetDist);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    const s = samples[bestIdx];
    return {
      index: idx,
      sampleIndex: bestIdx,
      x: s.x,
      y: s.y,
      angle: s.angle,
      nx: s.nx,
      ny: s.ny,
    };
  });

  // Boost pads
  const boostPads = def.boostRatios.map((ratio) => {
    const sampleIndex = Math.floor(ratio * samples.length) % samples.length;
    const s = samples[sampleIndex];
    return {
      sampleIndex,
      x: s.x,
      y: s.y,
      angle: s.angle,
    };
  });

  const built: BuiltTrack = {
    def,
    worldWidth: WORLD_WIDTH,
    worldHeight: WORLD_HEIGHT,
    samples,
    totalLength,
    checkpoints,
    boostPads,
  };
  trackCache.set(id, built);
  return built;
}

export function findNearestTrackSample(
  track: BuiltTrack,
  x: number,
  y: number
): { sample: TrackSample; index: number; distSq: number } {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  const samples = track.samples;
  for (let i = 0; i < samples.length; i++) {
    const dx = x - samples[i].x;
    const dy = y - samples[i].y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  return { sample: samples[bestIdx], index: bestIdx, distSq: bestDistSq };
}
