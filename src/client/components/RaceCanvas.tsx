import { useEffect, useRef } from "react";
import { createCarAtStart, stepCarPhysics } from "../../shared/physics";
import { getBuiltTrack } from "../../shared/tracks";
import {
  CAR_LIVERIES,
  type BuiltTrack,
  type CarState,
  type GameMode,
  type GhostFrame,
  type GhostRecording,
  type NetCarSnapshot,
  type RoomState,
  type TrackId,
} from "../../shared/types";
import { raceAudio } from "../audio";
import { InputManager } from "../input";

export interface LocalDriverConfig {
  id: string;
  name: string;
  liveryIndex: number;
}

export interface HudSnapshot {
  elapsedMs: number;
  countdownNum: number | null; // 3, 2, 1, 0 (GO), null
  cars: Array<{
    id: string;
    name: string;
    liveryIndex: number;
    lap: number;
    boost: number;
    speedKmh: number;
    progress: number;
    finished: boolean;
    finishTimeMs: number | null;
    bestLapMs: number | null;
  }>;
  allFinished: boolean;
  newPersonalBest: boolean;
}

interface RaceCanvasProps {
  mode: GameMode;
  trackId: TrackId;
  totalLaps: number;
  raceSeed: number;
  localDrivers: LocalDriverConfig[];
  onlineState: RoomState | null;
  myPlayerId: string | null;
  remoteSnapshotsRef: React.MutableRefObject<Map<string, NetCarSnapshot>>;
  serverClockOffsetRef: React.MutableRefObject<number>;
  followCam: boolean;
  /** True when paused in Solo/Local mode: freezes physics, timer, and countdown */
  paused: boolean;
  /** True when an overlay drawer is open (ignores driving inputs in all modes) */
  inputLocked: boolean;
  inputRef: React.MutableRefObject<InputManager>;
  bestGhost: GhostRecording | null;
  onSaveGhost: (rec: GhostRecording) => void;
  onSendCarState: (snap: NetCarSnapshot) => void;
  onHudUpdate: (hud: HudSnapshot) => void;
}

interface SmokeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  color: string;
}

interface InterpCar {
  x: number;
  y: number;
  angle: number;
  snap: NetCarSnapshot;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

function bakeTrackCanvas(track: BuiltTrack): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = track.worldWidth;
  c.height = track.worldHeight;
  const ctx = c.getContext("2d")!;
  const th = track.def.theme;
  const samples = track.samples;

  // Terrain base
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, track.worldWidth, track.worldHeight);

  // Subtle geometric contour / grid pattern
  ctx.fillStyle = th.bgAccent;
  if (th.id === "rally") {
    for (let y = 0; y < track.worldHeight; y += 28) {
      for (let x = 0; x < track.worldWidth; x += 28) {
        if ((x + y) % 56 === 0) ctx.fillRect(x, y, 2, 2);
      }
    }
  } else {
    ctx.strokeStyle = th.bgAccent;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < track.worldWidth; x += 64) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, track.worldHeight);
    }
    for (let y = 0; y < track.worldHeight; y += 64) {
      ctx.moveTo(0, y);
      ctx.lineTo(track.worldWidth, y);
    }
    ctx.stroke();
  }

  const traceLoop = () => {
    ctx.beginPath();
    ctx.moveTo(samples[0].x, samples[0].y);
    for (let i = 1; i < samples.length; i++) {
      ctx.lineTo(samples[i].x, samples[i].y);
    }
    ctx.closePath();
  };

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Gravel / runoff shoulder
  traceLoop();
  ctx.strokeStyle = th.shoulder;
  ctx.lineWidth = track.def.width + 52;
  ctx.stroke();

  // Alternating kerbs
  const kerbWidth = track.def.width + 16;
  const segLen = 5;
  for (let i = 0; i < samples.length; i += segLen) {
    const end = (i + segLen) % samples.length;
    ctx.beginPath();
    ctx.moveTo(samples[i].x, samples[i].y);
    for (let k = 1; k <= segLen; k++) {
      const s = samples[(i + k) % samples.length];
      ctx.lineTo(s.x, s.y);
    }
    ctx.strokeStyle = Math.floor(i / segLen) % 2 === 0 ? th.kerbA : th.kerbB;
    ctx.lineWidth = kerbWidth;
    ctx.stroke();
    if (end < i) break;
  }

  // Asphalt outer rim
  traceLoop();
  ctx.strokeStyle = th.asphaltEdge;
  ctx.lineWidth = track.def.width + 2;
  ctx.stroke();

  // Main asphalt
  traceLoop();
  ctx.strokeStyle = th.asphalt;
  ctx.lineWidth = track.def.width - 4;
  ctx.stroke();

  // Dashed center line
  traceLoop();
  ctx.save();
  ctx.setLineDash([18, 22]);
  ctx.strokeStyle = th.centerLine;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();

  // Boost pads (glowing chevrons)
  for (const pad of track.boostPads) {
    ctx.save();
    ctx.translate(pad.x, pad.y);
    ctx.rotate(pad.angle);
    ctx.fillStyle = th.hudAccent;
    ctx.globalAlpha = 0.25;
    ctx.fillRect(-26, -20, 52, 40);
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = th.hudAccent;
    ctx.lineWidth = 3.5;
    for (const ox of [-10, 4]) {
      ctx.beginPath();
      ctx.moveTo(ox - 7, -11);
      ctx.lineTo(ox + 6, 0);
      ctx.lineTo(ox - 7, 11);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Checkered start / finish line
  const start = track.checkpoints[0];
  ctx.save();
  ctx.translate(start.x, start.y);
  ctx.rotate(start.angle);
  const hw = track.def.width * 0.5 - 2;
  const rows = 8;
  const sq = (hw * 2) / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < 2; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? "#FFFFFF" : "#111111";
      ctx.fillRect(-sq + col * sq, -hw + r * sq, sq, sq);
    }
  }
  ctx.restore();

  // Subtle decorative scenery (trees for rally, streetlights for midnight)
  const stride = th.id === "rally" ? 16 : 24;
  for (let i = 0; i < samples.length; i += stride) {
    const s = samples[i];
    const side = i % (stride * 2) === 0 ? 1 : -1;
    const dist = track.def.width * 0.5 + (th.id === "rally" ? 86 : 48);
    const px = s.x + s.nx * side * dist;
    const py = s.y + s.ny * side * dist;

    // Make sure scenery isn't overlapping another part of the track
    let tooClose = false;
    for (let j = 0; j < samples.length; j += 6) {
      if (Math.hypot(px - samples[j].x, py - samples[j].y) < track.def.width * 0.5 + 30) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    if (th.id === "rally") {
      // Sunlit cypress/pine shadow + canopy
      ctx.fillStyle = "rgba(35, 31, 27, 0.2)";
      ctx.beginPath();
      ctx.arc(px + 6, py + 7, 15, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = i % 3 === 0 ? "#4D6B4A" : "#627F57";
      ctx.beginPath();
      ctx.arc(px, py, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#7B986C";
      ctx.beginPath();
      ctx.arc(px - 3, py - 3, 6, 0, Math.PI * 2);
      ctx.fill();
    } else if (th.id === "midnight") {
      // Amber streetlight pole
      ctx.fillStyle = "#475569";
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return c;
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  liveryIndex: number,
  isBoosting: boolean,
  isBraking: boolean,
  isNight: boolean,
  alpha = 1,
  label?: string
) {
  const liv = CAR_LIVERIES[liveryIndex % CAR_LIVERIES.length];

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Nighttime headlight cones
  if (isNight && alpha > 0.5) {
    const grad = ctx.createRadialGradient(18, 0, 4, 95, 0, 140);
    grad.addColorStop(0, "rgba(255, 244, 200, 0.42)");
    grad.addColorStop(1, "rgba(255, 244, 200, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(14, -7);
    ctx.lineTo(190, -56);
    ctx.lineTo(190, 56);
    ctx.lineTo(14, 7);
    ctx.closePath();
    ctx.fill();
  }

  // Contact shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.beginPath();
  ctx.roundRect(-15, -7, 32, 18, 5);
  ctx.fill();

  // Boost flames
  if (isBoosting) {
    const fl = 12 + Math.random() * 14;
    ctx.fillStyle = "#FF6B00";
    ctx.beginPath();
    ctx.moveTo(-16, -6);
    ctx.lineTo(-16 - fl, -3.5);
    ctx.lineTo(-16, -1);
    ctx.moveTo(-16, 1);
    ctx.lineTo(-16 - fl, 3.5);
    ctx.lineTo(-16, 6);
    ctx.fill();

    ctx.fillStyle = "#FFF3B0";
    ctx.beginPath();
    ctx.moveTo(-16, -5);
    ctx.lineTo(-16 - fl * 0.55, -3.5);
    ctx.lineTo(-16, -2);
    ctx.moveTo(-16, 2);
    ctx.lineTo(-16 - fl * 0.55, 3.5);
    ctx.lineTo(-16, 5);
    ctx.fill();
  }

  // Tires
  ctx.fillStyle = "#111214";
  ctx.fillRect(-13, -10, 9, 3);
  ctx.fillRect(-13, 7, 9, 3);
  ctx.fillRect(6, -10, 8, 3);
  ctx.fillRect(6, 7, 8, 3);

  // Chassis body
  ctx.fillStyle = liv.body;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(-16, -8.5, 32, 17, 5);
  ctx.fill();
  ctx.stroke();

  // Center racing stripe
  ctx.fillStyle = liv.stripe;
  ctx.fillRect(-15, -2.6, 30, 5.2);

  // Windshield & cabin
  ctx.fillStyle = "#1A1F29";
  ctx.beginPath();
  ctx.roundRect(-5, -6, 12, 12, 3);
  ctx.fill();

  // Rear wing
  ctx.fillStyle = liv.accent;
  ctx.fillRect(-16, -8, 3, 16);

  // Headlights
  ctx.fillStyle = "#FFFBEB";
  ctx.fillRect(14, -6.5, 2.2, 3.2);
  ctx.fillRect(14, 3.3, 2.2, 3.2);

  // Brake lights
  if (isBraking) {
    ctx.fillStyle = "#FF1E1E";
    ctx.shadowColor = "#FF1E1E";
    ctx.shadowBlur = 10;
    ctx.fillRect(-17, -6.5, 2.2, 3.6);
    ctx.fillRect(-17, 2.9, 2.2, 3.6);
    ctx.shadowBlur = 0;
  }

  ctx.restore();

  // Optional overhead driver tag
  if (label) {
    ctx.save();
    ctx.font = '700 11px "IBM Plex Mono", monospace';
    ctx.textAlign = "center";
    ctx.fillStyle = isNight ? "rgba(255,255,255,0.88)" : "rgba(17,17,17,0.85)";
    ctx.fillText(label, x, y - 16);
    ctx.restore();
  }
}

export function RaceCanvas({
  mode,
  trackId,
  totalLaps,
  raceSeed,
  localDrivers,
  onlineState,
  myPlayerId,
  remoteSnapshotsRef,
  serverClockOffsetRef,
  followCam,
  paused,
  inputLocked,
  inputRef,
  bestGhost,
  onSaveGhost,
  onSendCarState,
  onHudUpdate,
}: RaceCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    mode,
    trackId,
    totalLaps,
    localDrivers,
    onlineState,
    myPlayerId,
    followCam,
    paused,
    inputLocked,
    bestGhost,
    onSaveGhost,
    onSendCarState,
    onHudUpdate,
  });
  propsRef.current = {
    mode,
    trackId,
    totalLaps,
    localDrivers,
    onlineState,
    myPlayerId,
    followCam,
    paused,
    inputLocked,
    bestGhost,
    onSaveGhost,
    onSendCarState,
    onHudUpdate,
  };

  useEffect(() => {
    const track = getBuiltTrack(trackId);
    const baked = bakeTrackCanvas(track);

    const skidCanvas = document.createElement("canvas");
    skidCanvas.width = track.worldWidth;
    skidCanvas.height = track.worldHeight;
    const skidCtx = skidCanvas.getContext("2d")!;

    // Spawn local cars
    const cars: CarState[] = localDrivers.map((d, i) => {
      const slot =
        mode === "online" && onlineState
          ? Math.max(
              0,
              onlineState.players.findIndex((p) => p.id === d.id)
            )
          : i;
      return createCarAtStart(track, slot, d.id, d.name, d.liveryIndex);
    });

    const smoke: SmokeParticle[] = [];
    const interpMap = new Map<string, InterpCar>();
    const recordedGhost: GhostFrame[] = [];
    let lastGhostSampleMs = -999;
    let savedGhostThisRun = false;
    let newPersonalBest = false;

    const localStartWallMs = performance.now();
    let pausedAccumMs = 0;
    const LOCAL_COUNTDOWN_MS = 3000;
    let lastCountdownSpoken = 4;
    let lastNetSendMs = 0;
    let lastHudSendMs = 0;
    let lastFrameMs = performance.now();
    let camX = cars[0]?.x ?? track.worldWidth * 0.5;
    let camY = cars[0]?.y ?? track.worldHeight * 0.5;
    let goBannerUntilMs = 0;

    let rafId = 0;

    const loop = (now: number) => {
      const rawDeltaMs = Math.min(100, Math.max(0, now - lastFrameMs));
      const dt = Math.min(0.05, rawDeltaMs / 1000);
      lastFrameMs = now;

      const p = propsRef.current;
      const isFrozen = p.paused && p.mode !== "online";
      const singlePlayer = p.localDrivers.length === 1;

      if (isFrozen) {
        pausedAccumMs += rawDeltaMs;
        if (goBannerUntilMs > 0) goBannerUntilMs += rawDeltaMs;
        raceAudio.updateTelemetry(false, 0, false, false);
        rafId = requestAnimationFrame(loop);
        return;
      }

      // Determine countdown & racing state
      let canDrive = false;
      let raceElapsedMs = 0;
      let countdownNum: number | null = null;

      if (p.mode === "online" && p.onlineState) {
        const estServerNow = Date.now() + serverClockOffsetRef.current;
        if (
          p.onlineState.phase === "countdown" &&
          p.onlineState.countdownEndsAt
        ) {
          const rem = p.onlineState.countdownEndsAt - estServerNow;
          countdownNum = Math.max(1, Math.ceil(rem / 1000));
        } else if (
          p.onlineState.phase === "racing" ||
          p.onlineState.phase === "finished"
        ) {
          canDrive = p.onlineState.phase === "racing";
          raceElapsedMs = p.onlineState.raceStartedAt
            ? Math.max(0, estServerNow - p.onlineState.raceStartedAt)
            : 0;
        }
      } else {
        const sinceStart = Math.max(0, now - localStartWallMs - pausedAccumMs);
        if (sinceStart < LOCAL_COUNTDOWN_MS) {
          countdownNum = Math.max(
            1,
            Math.ceil((LOCAL_COUNTDOWN_MS - sinceStart) / 1000)
          );
        } else {
          canDrive = true;
          raceElapsedMs = sinceStart - LOCAL_COUNTDOWN_MS;
        }
      }

      // Countdown beeps
      if (countdownNum !== null && countdownNum < lastCountdownSpoken) {
        lastCountdownSpoken = countdownNum;
        raceAudio.playCountdown(false);
      } else if (canDrive && lastCountdownSpoken > 0) {
        lastCountdownSpoken = 0;
        goBannerUntilMs = now + 700;
        raceAudio.playCountdown(true);
      }

      const displayCountdown =
        countdownNum !== null ? countdownNum : now < goBannerUntilMs ? 0 : null;

      // Step local car physics
      let maxSpeedRatio = 0;
      let anyBoosting = false;
      let anyDrifting = false;

      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        const prevX = car.x;
        const prevY = car.y;
        const input = p.inputLocked
          ? { throttle: 0, brake: 0, steer: 0, boost: false }
          : inputRef.current.read(i, singlePlayer);
        const step = stepCarPhysics(
          car,
          input,
          track,
          dt,
          raceElapsedMs,
          p.totalLaps,
          canDrive
        );

        if (step.hitBoostPad) raceAudio.playBoostPad();
        if (step.finishedNow) raceAudio.playFinish();
        else if (step.lapCompleted) raceAudio.playLap();

        if (car.isDrifting && canDrive && !car.finished) {
          anyDrifting = true;
          // Draw persistent dual rear tire skid marks
          const cos = Math.cos(car.angle);
          const sin = Math.sin(car.angle);
          const nx = -sin;
          const ny = cos;
          skidCtx.strokeStyle = track.def.theme.skidColor;
          skidCtx.lineWidth = 3;
          for (const side of [-7, 7]) {
            skidCtx.beginPath();
            skidCtx.moveTo(prevX - cos * 11 + nx * side, prevY - sin * 11 + ny * side);
            skidCtx.lineTo(car.x - cos * 11 + nx * side, car.y - sin * 11 + ny * side);
            skidCtx.stroke();
          }
          // Smoke puff
          if (Math.random() < 0.7) {
            smoke.push({
              x: car.x - cos * 14 + (Math.random() - 0.5) * 8,
              y: car.y - sin * 14 + (Math.random() - 0.5) * 8,
              vx: (Math.random() - 0.5) * 28,
              vy: (Math.random() - 0.5) * 28,
              r: 4 + Math.random() * 4,
              alpha: 0.65,
              color: track.def.theme.smokeColor,
            });
          }
        }

        if (car.isBoosting) anyBoosting = true;
        maxSpeedRatio = Math.max(maxSpeedRatio, car.speed / 490);
      }

      raceAudio.updateTelemetry(
        canDrive && cars.some((c) => !c.finished),
        maxSpeedRatio,
        anyBoosting,
        anyDrifting
      );

      // Record solo ghost at 20 Hz
      if (p.mode === "solo" && cars[0] && canDrive && !cars[0].finished) {
        if (raceElapsedMs - lastGhostSampleMs >= 50) {
          lastGhostSampleMs = raceElapsedMs;
          recordedGhost.push({
            t: Math.round(raceElapsedMs),
            x: Math.round(cars[0].x * 10) / 10,
            y: Math.round(cars[0].y * 10) / 10,
            a: Math.round(cars[0].angle * 1000) / 1000,
          });
        }
      }
      if (
        p.mode === "solo" &&
        cars[0]?.finished &&
        cars[0].finishTimeMs !== null &&
        !savedGhostThisRun
      ) {
        savedGhostThisRun = true;
        if (!p.bestGhost || cars[0].finishTimeMs < p.bestGhost.timeMs) {
          newPersonalBest = true;
          p.onSaveGhost({
            trackId: p.trackId,
            totalLaps: p.totalLaps,
            timeMs: cars[0].finishTimeMs,
            frames: recordedGhost,
          });
        }
      }

      // Send online car snapshot at 20 Hz
      if (
        p.mode === "online" &&
        cars[0] &&
        p.onlineState &&
        (p.onlineState.phase === "racing" || p.onlineState.phase === "countdown")
      ) {
        if (now - lastNetSendMs >= 50 || cars[0].finished) {
          lastNetSendMs = now;
          const c = cars[0];
          p.onSendCarState({
            id: c.id,
            x: Math.round(c.x * 10) / 10,
            y: Math.round(c.y * 10) / 10,
            angle: Math.round(c.angle * 1000) / 1000,
            speed: Math.round(c.speed),
            isDrifting: c.isDrifting,
            isBoosting: c.isBoosting,
            isBraking: c.isBraking,
            lap: c.lap,
            progress: Math.round(c.progress * 10) / 10,
            finished: c.finished,
            finishTimeMs: c.finishTimeMs,
            bestLapMs: c.bestLapMs,
          });
        }
      }

      // Interpolate remote online rivals
      for (const [id, snap] of remoteSnapshotsRef.current.entries()) {
        if (id === p.myPlayerId) continue;
        const existing = interpMap.get(id);
        if (!existing) {
          interpMap.set(id, { x: snap.x, y: snap.y, angle: snap.angle, snap });
        } else {
          const factor = Math.min(1, dt * 16);
          existing.x += (snap.x - existing.x) * factor;
          existing.y += (snap.y - existing.y) * factor;
          existing.angle = lerpAngle(existing.angle, snap.angle, factor);
          existing.snap = snap;
        }
      }

      // Render canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const cssW = canvas.clientWidth;
          const cssH = canvas.clientHeight;
          if (
            canvas.width !== Math.round(cssW * dpr) ||
            canvas.height !== Math.round(cssH * dpr)
          ) {
            canvas.width = Math.round(cssW * dpr);
            canvas.height = Math.round(cssH * dpr);
          }

          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.fillStyle = track.def.theme.bg;
          ctx.fillRect(0, 0, cssW, cssH);

          // Camera transform: full-track fit vs smooth follow-cam
          const useFollow = p.followCam && p.localDrivers.length === 1 && cars[0];
          if (useFollow) {
            camX += (cars[0].x - camX) * Math.min(1, dt * 7);
            camY += (cars[0].y - camY) * Math.min(1, dt * 7);
            const zoom = Math.max(0.85, Math.min(1.25, Math.min(cssW, cssH) / 560));
            ctx.translate(cssW * 0.5, cssH * 0.5);
            ctx.scale(zoom, zoom);
            ctx.translate(-camX, -camY);
          } else {
            const scale = Math.min(
              cssW / track.worldWidth,
              cssH / track.worldHeight
            );
            const ox = (cssW - track.worldWidth * scale) * 0.5;
            const oy = (cssH - track.worldHeight * scale) * 0.5;
            ctx.translate(ox, oy);
            ctx.scale(scale, scale);
          }

          // Track + persistent skid marks
          ctx.drawImage(baked, 0, 0);
          ctx.drawImage(skidCanvas, 0, 0);

          // Smoke particles
          for (let i = smoke.length - 1; i >= 0; i--) {
            const pt = smoke[i];
            pt.x += pt.vx * dt;
            pt.y += pt.vy * dt;
            pt.r += 16 * dt;
            pt.alpha -= 1.2 * dt;
            if (pt.alpha <= 0.02) {
              smoke.splice(i, 1);
            } else {
              ctx.save();
              ctx.globalAlpha = pt.alpha;
              ctx.fillStyle = pt.color;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }

          // Draw personal-best ghost in Solo mode
          if (
            p.mode === "solo" &&
            p.bestGhost &&
            p.bestGhost.frames.length > 1 &&
            canDrive
          ) {
            const frames = p.bestGhost.frames;
            let idx = 0;
            while (idx < frames.length - 2 && frames[idx + 1].t < raceElapsedMs) {
              idx++;
            }
            const f0 = frames[idx];
            const f1 = frames[idx + 1];
            const span = Math.max(1, f1.t - f0.t);
            const frac = Math.max(0, Math.min(1, (raceElapsedMs - f0.t) / span));
            const gx = f0.x + (f1.x - f0.x) * frac;
            const gy = f0.y + (f1.y - f0.y) * frac;
            const ga = lerpAngle(f0.a, f1.a, frac);
            drawCar(
              ctx,
              gx,
              gy,
              ga,
              6,
              false,
              false,
              false,
              0.38,
              "PB GHOST"
            );
          }

          // Draw remote online rival cars (translucent, no lag-bumping)
          if (p.mode === "online" && p.onlineState) {
            for (const [id, ic] of interpMap.entries()) {
              const rp = p.onlineState.players.find((pl) => pl.id === id);
              if (!rp || !rp.connected) continue;
              drawCar(
                ctx,
                ic.x,
                ic.y,
                ic.angle,
                rp.liveryIndex,
                ic.snap.isBoosting,
                ic.snap.isBraking,
                track.def.theme.isNight,
                0.72,
                rp.name
              );
            }
          }

          // Draw local cars
          for (const car of cars) {
            drawCar(
              ctx,
              car.x,
              car.y,
              car.angle,
              car.liveryIndex,
              car.isBoosting,
              car.isBraking,
              track.def.theme.isNight,
              1,
              p.localDrivers.length > 1 ? car.name : undefined
            );
          }

          // Nighttime ambient tint + amber streetlight glow halos
          if (track.def.theme.isNight) {
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            for (let i = 0; i < track.samples.length; i += 24) {
              const s = track.samples[i];
              const side = i % 48 === 0 ? 1 : -1;
              const px = s.x + s.nx * side * (track.def.width * 0.5 + 48);
              const py = s.y + s.ny * side * (track.def.width * 0.5 + 48);
              const g = ctx.createRadialGradient(px, py, 2, px, py, 56);
              g.addColorStop(0, "rgba(251, 191, 36, 0.24)");
              g.addColorStop(1, "rgba(251, 191, 36, 0)");
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(px, py, 56, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }

          ctx.restore();
        }
      }

      // Push HUD update to React at ~12 Hz (avoid 60fps React re-renders)
      if (now - lastHudSendMs >= 80) {
        lastHudSendMs = now;
        const hudCars = cars.map((c) => ({
          id: c.id,
          name: c.name,
          liveryIndex: c.liveryIndex,
          lap: c.lap,
          boost: Math.round(c.boost),
          speedKmh: Math.round(c.speed * 0.42),
          progress: c.progress,
          finished: c.finished,
          finishTimeMs: c.finishTimeMs,
          bestLapMs: c.bestLapMs,
        }));

        if (p.mode === "online" && p.onlineState) {
          for (const rp of p.onlineState.players) {
            if (rp.id === p.myPlayerId) continue;
            const snap = remoteSnapshotsRef.current.get(rp.id);
            hudCars.push({
              id: rp.id,
              name: rp.name,
              liveryIndex: rp.liveryIndex,
              lap: snap?.lap ?? rp.lap,
              boost: 0,
              speedKmh: Math.round((snap?.speed ?? 0) * 0.42),
              progress: snap?.progress ?? rp.progress,
              finished: rp.finished || Boolean(snap?.finished),
              finishTimeMs: rp.finishTimeMs ?? snap?.finishTimeMs ?? null,
              bestLapMs: rp.bestLapMs ?? snap?.bestLapMs ?? null,
            });
          }
        }

        hudCars.sort((a, b) => b.progress - a.progress);

        p.onHudUpdate({
          elapsedMs: Math.round(raceElapsedMs),
          countdownNum: displayCountdown,
          cars: hudCars,
          allFinished:
            p.mode === "online"
              ? p.onlineState?.phase === "finished"
              : cars.every((c) => c.finished),
          newPersonalBest,
        });
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      raceAudio.updateTelemetry(false, 0, false, false);
    };
  }, [raceSeed, trackId, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  return <canvas ref={canvasRef} className="race-canvas" />;
}
