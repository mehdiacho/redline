import { findNearestTrackSample } from "./tracks";
import type { BuiltTrack, CarInput, CarState } from "./types";

const MAX_SPEED = 490;
const BOOST_MAX_SPEED = 665;
const OFF_TRACK_MAX_SPEED = 290;
const ACCEL = 520;
const BOOST_ACCEL = 860;
const BRAKE_DECEL = 640;
const REVERSE_MAX = -160;
const DRAG = 1.45;
const OFF_TRACK_DRAG = 3.2;
const STEER_RATE = 3.35;
const GRIP_NORMAL = 8.4;
const GRIP_DRIFT = 3.1;
const BOOST_DRAIN_PER_SEC = 48;
const BOOST_PASSIVE_PER_SEC = 5.5;
const BOOST_DRIFT_PER_SEC = 22;

export function createCarAtStart(
  track: BuiltTrack,
  slotIndex: number,
  id: string,
  name: string,
  liveryIndex: number
): CarState {
  const start = track.checkpoints[0];
  // Staggered 2-column starting grid behind the start line
  const row = Math.floor(slotIndex / 2);
  const col = slotIndex % 2 === 0 ? -1 : 1;
  const backOffset = 38 + row * 42;
  const sideOffset = col * 24;

  const cos = Math.cos(start.angle);
  const sin = Math.sin(start.angle);

  return {
    id,
    name,
    liveryIndex,
    x: start.x - cos * backOffset + start.nx * sideOffset,
    y: start.y - sin * backOffset + start.ny * sideOffset,
    vx: 0,
    vy: 0,
    angle: start.angle,
    angularVel: 0,
    speed: 0,
    boost: 50,
    isBoosting: false,
    isDrifting: false,
    isBraking: false,
    onTrack: true,
    lap: 1,
    nextCheckpoint: 1,
    finished: false,
    finishTimeMs: null,
    bestLapMs: null,
    lapStartMs: 0,
    progress: 0,
    boostPadCooldown: 0,
  };
}

export interface StepResult {
  lapCompleted: boolean;
  finishedNow: boolean;
  hitCheckpoint: boolean;
  hitBoostPad: boolean;
}

export function stepCarPhysics(
  car: CarState,
  input: CarInput,
  track: BuiltTrack,
  dt: number,
  raceElapsedMs: number,
  totalLaps: number,
  canDrive: boolean
): StepResult {
  const res: StepResult = {
    lapCompleted: false,
    finishedNow: false,
    hitCheckpoint: false,
    hitBoostPad: false,
  };

  if (car.boostPadCooldown > 0) {
    car.boostPadCooldown = Math.max(0, car.boostPadCooldown - dt);
  }

  const effectiveInput: CarInput =
    canDrive && !car.finished
      ? input
      : { throttle: 0, brake: car.finished ? 0.5 : 0, steer: 0, boost: false };

  const nearest = findNearestTrackSample(track, car.x, car.y);
  const distFromCenter = Math.sqrt(nearest.distSq);
  const halfWidth = track.def.width * 0.5;
  car.onTrack = distFromCenter <= halfWidth + 8;

  const fx = Math.cos(car.angle);
  const fy = Math.sin(car.angle);
  const rx = -fy;
  const ry = fx;

  let forwardVel = car.vx * fx + car.vy * fy;
  let lateralVel = car.vx * rx + car.vy * ry;

  // Boost activation & meter
  const wantsBoost = effectiveInput.boost && car.boost > 2 && forwardVel > 60;
  car.isBoosting = wantsBoost;
  if (wantsBoost) {
    car.boost = Math.max(0, car.boost - BOOST_DRAIN_PER_SEC * dt);
  }

  // Boost pads on track
  if (canDrive && !car.finished && car.boostPadCooldown <= 0) {
    for (const pad of track.boostPads) {
      const d = Math.hypot(car.x - pad.x, car.y - pad.y);
      if (d < 34) {
        forwardVel = Math.max(forwardVel + 210, BOOST_MAX_SPEED);
        car.boost = Math.min(100, car.boost + 30);
        car.boostPadCooldown = 0.9;
        car.isBoosting = true;
        res.hitBoostPad = true;
        break;
      }
    }
  }

  // Steering (responsive at speed, gentle when crawling, reversed in reverse)
  const absSpeed = Math.abs(forwardVel);
  const steerFactor = Math.min(1, absSpeed / 110) * (forwardVel >= -5 ? 1 : -1);
  const targetAngVel = effectiveInput.steer * STEER_RATE * steerFactor;
  car.angularVel += (targetAngVel - car.angularVel) * Math.min(1, dt * 14);
  car.angle += car.angularVel * dt;

  // Recompute forward/right basis after rotation
  const nfx = Math.cos(car.angle);
  const nfy = Math.sin(car.angle);
  const nrx = -nfy;
  const nry = nfx;

  forwardVel = car.vx * nfx + car.vy * nfy;
  lateralVel = car.vx * nrx + car.vy * nry;

  // Acceleration / braking
  car.isBraking = false;
  if (effectiveInput.throttle > 0) {
    const accelRate = car.isBoosting ? BOOST_ACCEL : ACCEL;
    forwardVel += effectiveInput.throttle * accelRate * dt;
  }
  if (effectiveInput.brake > 0) {
    if (forwardVel > 20) {
      forwardVel -= effectiveInput.brake * BRAKE_DECEL * dt;
      car.isBraking = true;
    } else {
      forwardVel -= effectiveInput.brake * (ACCEL * 0.55) * dt;
    }
  }

  // Drag & speed cap
  const drag = car.onTrack ? DRAG : OFF_TRACK_DRAG;
  forwardVel *= Math.max(0, 1 - drag * dt);

  const maxSpeed = car.isBoosting
    ? BOOST_MAX_SPEED
    : car.onTrack
    ? MAX_SPEED
    : OFF_TRACK_MAX_SPEED;
  forwardVel = Math.max(REVERSE_MAX, Math.min(maxSpeed, forwardVel));

  // Drift detection & lateral grip (kicks the tail out smoothly when cornering hard)
  const lateralSpeed = Math.abs(lateralVel);
  const hardCorner =
    Math.abs(effectiveInput.steer) > 0.65 && forwardVel > 240 && car.onTrack;
  car.isDrifting =
    (hardCorner && lateralSpeed > 42) || (lateralSpeed > 95 && forwardVel > 170);

  const grip = car.isDrifting ? GRIP_DRIFT : car.onTrack ? GRIP_NORMAL : 5.2;
  lateralVel *= Math.max(0, 1 - grip * dt);

  // Refill boost from drifting & passive regen
  if (canDrive && !car.finished && !car.isBoosting) {
    const regen = car.isDrifting ? BOOST_DRIFT_PER_SEC : BOOST_PASSIVE_PER_SEC;
    car.boost = Math.min(100, car.boost + regen * dt);
  }

  car.vx = nfx * forwardVel + nrx * lateralVel;
  car.vy = nfy * forwardVel + nry * lateralVel;

  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = Math.hypot(car.vx, car.vy);

  // Soft outer wall containment so cars stay inside the playable arena
  const maxOffset = halfWidth + 92;
  const afterNearest = findNearestTrackSample(track, car.x, car.y);
  const afterDist = Math.sqrt(afterNearest.distSq);
  if (afterDist > maxOffset) {
    const pushX = (car.x - afterNearest.sample.x) / (afterDist || 1);
    const pushY = (car.y - afterNearest.sample.y) / (afterDist || 1);
    car.x = afterNearest.sample.x + pushX * maxOffset;
    car.y = afterNearest.sample.y + pushY * maxOffset;
    // Dampen outward velocity
    const vn = car.vx * pushX + car.vy * pushY;
    if (vn > 0) {
      car.vx -= pushX * vn * 1.15;
      car.vy -= pushY * vn * 1.15;
    }
  }

  // Clamp within world bounds
  car.x = Math.max(24, Math.min(track.worldWidth - 24, car.x));
  car.y = Math.max(24, Math.min(track.worldHeight - 24, car.y));

  // Sequential checkpoint & lap crossing detection
  if (canDrive && !car.finished) {
    const cp = track.checkpoints[car.nextCheckpoint];
    const cpDist = Math.hypot(car.x - cp.x, car.y - cp.y);
    if (cpDist <= halfWidth + 32) {
      if (car.nextCheckpoint === 0) {
        // Completed a lap!
        const lapTime = Math.max(0, raceElapsedMs - car.lapStartMs);
        if (car.bestLapMs === null || lapTime < car.bestLapMs) {
          car.bestLapMs = Math.round(lapTime);
        }
        car.lapStartMs = raceElapsedMs;
        res.lapCompleted = true;

        if (car.lap >= totalLaps) {
          car.finished = true;
          car.finishTimeMs = Math.round(raceElapsedMs);
          res.finishedNow = true;
        } else {
          car.lap += 1;
          car.nextCheckpoint = 1;
        }
      } else {
        car.nextCheckpoint = (car.nextCheckpoint + 1) % track.checkpoints.length;
        res.hitCheckpoint = true;
      }
    }
  }

  // Continuous progress score for live race standings
  car.progress = car.finished
    ? (totalLaps + 10) * track.totalLength - (car.finishTimeMs ?? 0) * 0.001
    : (car.lap - 1) * track.totalLength + afterNearest.sample.dist;

  return res;
}
