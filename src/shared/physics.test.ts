import { describe, expect, it } from "vitest";
import { createCarAtStart, stepCarPhysics } from "./physics";
import { getBuiltTrack, TRACK_LIST } from "./tracks";

describe("REDLINE tracks & 2D drift physics", () => {
  it("builds all 3 closed tracks with checkpoints and boost pads", () => {
    for (const def of TRACK_LIST) {
      const track = getBuiltTrack(def.id);
      expect(track.samples.length).toBeGreaterThan(200);
      expect(track.totalLength).toBeGreaterThan(2000);
      expect(track.checkpoints).toHaveLength(def.checkpointCount);
      expect(track.boostPads.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("accelerates forward on throttle and respects boost", () => {
    const track = getBuiltTrack("valle");
    const car = createCarAtStart(track, 0, "p1", "Driver", 0);

    for (let i = 0; i < 60; i++) {
      stepCarPhysics(
        car,
        { throttle: 1, brake: 0, steer: 0, boost: false },
        track,
        1 / 60,
        i * 16,
        3,
        true
      );
    }
    const cruiseSpeed = car.speed;
    expect(cruiseSpeed).toBeGreaterThan(250);

    for (let i = 0; i < 20; i++) {
      stepCarPhysics(
        car,
        { throttle: 1, brake: 0, steer: 0, boost: true },
        track,
        1 / 60,
        1000 + i * 16,
        3,
        true
      );
    }
    expect(car.speed).toBeGreaterThan(cruiseSpeed);
  });

  it("does not allow driving during countdown (canDrive = false)", () => {
    const track = getBuiltTrack("gp01");
    const car = createCarAtStart(track, 0, "p1", "Driver", 0);
    const startX = car.x;
    const startY = car.y;

    stepCarPhysics(
      car,
      { throttle: 1, brake: 0, steer: 0.5, boost: true },
      track,
      1 / 60,
      0,
      3,
      false
    );

    expect(car.x).toBe(startX);
    expect(car.y).toBe(startY);
  });

  it("requires sequential checkpoints before counting a lap", () => {
    const track = getBuiltTrack("touge");
    const car = createCarAtStart(track, 0, "p1", "Driver", 0);

    // Park directly on finish line without hitting checkpoints 1..3
    car.x = track.checkpoints[0].x;
    car.y = track.checkpoints[0].y;
    const res = stepCarPhysics(
      car,
      { throttle: 0, brake: 0, steer: 0, boost: false },
      track,
      1 / 60,
      5000,
      3,
      true
    );
    expect(res.lapCompleted).toBe(false);
    expect(car.lap).toBe(1);
    expect(car.nextCheckpoint).toBe(1);
  });
});
