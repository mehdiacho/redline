import type { CarInput } from "../shared/types";

export interface KeyBindingInfo {
  slot: number;
  label: string;
  move: string;
  boost: string;
}

export const KEY_BINDINGS: readonly KeyBindingInfo[] = [
  { slot: 0, label: "P1", move: "W A S D", boost: "L-SHIFT" },
  { slot: 1, label: "P2", move: "I J K L", boost: "SPACE" },
  { slot: 2, label: "P3", move: "ARROWS", boost: "R-SHIFT" },
] as const;

export interface TouchState {
  left: boolean;
  right: boolean;
  brake: boolean;
  boost: boolean;
  active: boolean;
}

const PREVENT_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);

const DEADZONE = 0.16;

function readGamepad(index: number): CarInput | null {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return null;
  const pads = navigator.getGamepads();
  const connected: Gamepad[] = [];
  for (const p of pads) {
    if (p && p.connected) connected.push(p);
  }
  const pad = connected[index];
  if (!pad) return null;

  let steer = pad.axes[0] ?? 0;
  if (Math.abs(steer) < DEADZONE) steer = 0;
  else steer = (steer - Math.sign(steer) * DEADZONE) / (1 - DEADZONE);

  // D-pad left/right fallback (buttons 14/15 in standard Xbox mapping)
  if (pad.buttons[14]?.pressed) steer = -1;
  if (pad.buttons[15]?.pressed) steer = 1;

  // RT (7) analog trigger or A (0) button
  const rt = pad.buttons[7]?.value ?? 0;
  const btnA = pad.buttons[0]?.pressed ? 1 : 0;
  const throttle = Math.max(rt, btnA);

  // LT (6) analog trigger or X (2) button
  const lt = pad.buttons[6]?.value ?? 0;
  const btnX = pad.buttons[2]?.pressed ? 1 : 0;
  const brake = Math.max(lt, btnX);

  // B (1) or RB (5) for Boost
  const boost = Boolean(pad.buttons[1]?.pressed || pad.buttons[5]?.pressed);

  return {
    throttle: Math.min(1, Math.max(0, throttle)),
    brake: Math.min(1, Math.max(0, brake)),
    steer: Math.min(1, Math.max(-1, steer)),
    boost,
  };
}

export function getConnectedGamepadCount(): number {
  if (typeof navigator === "undefined" || !navigator.getGamepads) return 0;
  let count = 0;
  for (const p of navigator.getGamepads()) {
    if (p && p.connected) count++;
  }
  return count;
}

export class InputManager {
  private keys = new Set<string>();
  public touch: TouchState = {
    left: false,
    right: false,
    brake: false,
    boost: false,
    active: false,
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (PREVENT_SCROLL_KEYS.has(e.code)) {
      e.preventDefault();
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onBlur = () => {
    this.keys.clear();
  };

  attach(): void {
    window.addEventListener("keydown", this.onKeyDown, { passive: false });
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.keys.clear();
  }

  private has(...codes: string[]): boolean {
    for (const c of codes) {
      if (this.keys.has(c)) return true;
    }
    return false;
  }

  /**
   * Reads combined keyboard + Xbox Gamepad + (for slot 0) mobile touch input.
   * When `singlePlayer` is true, slot 0 accepts BOTH WASD and Arrow keys.
   */
  read(slot: number, singlePlayer: boolean): CarInput {
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    let boost = false;

    if (slot === 0) {
      if (
        this.has("KeyW") ||
        (singlePlayer && this.has("ArrowUp"))
      ) {
        throttle = 1;
      }
      if (
        this.has("KeyS") ||
        (singlePlayer && this.has("ArrowDown"))
      ) {
        brake = 1;
      }
      if (
        this.has("KeyA") ||
        (singlePlayer && this.has("ArrowLeft"))
      ) {
        steer -= 1;
      }
      if (
        this.has("KeyD") ||
        (singlePlayer && this.has("ArrowRight"))
      ) {
        steer += 1;
      }
      if (
        this.has("ShiftLeft", "KeyE", "KeyQ") ||
        (singlePlayer && this.has("Space", "ShiftRight"))
      ) {
        boost = true;
      }

      // Mobile touch (auto-accelerate when touch controls are engaged)
      if (this.touch.active) {
        if (!this.touch.brake) throttle = 1;
        else brake = 1;
        if (this.touch.left) steer = -1;
        if (this.touch.right) steer = 1;
        if (this.touch.boost) boost = true;
      }
    } else if (slot === 1) {
      if (this.has("KeyI")) throttle = 1;
      if (this.has("KeyK")) brake = 1;
      if (this.has("KeyJ")) steer -= 1;
      if (this.has("KeyL")) steer += 1;
      if (this.has("Space", "KeyU", "KeyO")) boost = true;
    } else if (slot === 2) {
      if (this.has("ArrowUp")) throttle = 1;
      if (this.has("ArrowDown")) brake = 1;
      if (this.has("ArrowLeft")) steer -= 1;
      if (this.has("ArrowRight")) steer += 1;
      if (this.has("ShiftRight", "Slash", "Enter")) boost = true;
    }

    // Merge Xbox / standard Gamepad
    const pad = readGamepad(slot);
    if (pad) {
      throttle = Math.max(throttle, pad.throttle);
      brake = Math.max(brake, pad.brake);
      if (Math.abs(pad.steer) > Math.abs(steer)) {
        steer = pad.steer;
      }
      boost = boost || pad.boost;
    }

    return { throttle, brake, steer, boost };
  }
}
