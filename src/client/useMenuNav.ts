import { useEffect } from "react";

type Direction = "up" | "down" | "left" | "right";

interface MenuNavOptions {
  /** Whether menu navigation is currently active (disable while actively driving) */
  enabled: boolean;
  onMove?: () => void;
  onConfirm?: () => void;
  onBack?: () => void;
  onStart?: () => void;
}

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled):not([aria-hidden="true"]):not(.touch-btn)',
  'a[href]:not([aria-hidden="true"])',
  'input:not(:disabled):not([type="hidden"])',
].join(",");

function getFocusableElements(): HTMLElement[] {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  );
  // If a modal/finish overlay is open, scope navigation strictly to it
  const overlay = document.querySelector<HTMLElement>(".finish-overlay");
  const scoped = overlay
    ? nodes.filter((el) => overlay.contains(el))
    : nodes;

  return scoped.filter((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  });
}

function findNextInDirection(
  current: HTMLElement | null,
  dir: Direction,
  items: HTMLElement[]
): HTMLElement | null {
  if (items.length === 0) return null;
  if (!current || !items.includes(current)) {
    return items[0];
  }

  const curRect = current.getBoundingClientRect();
  const cx = curRect.left + curRect.width * 0.5;
  const cy = curRect.top + curRect.height * 0.5;

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const el of items) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width * 0.5;
    const ty = r.top + r.height * 0.5;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let secondary = 0;
    if (dir === "right") {
      if (dx <= 6) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === "left") {
      if (dx >= -6) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === "down") {
      if (dy <= 6) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else if (dir === "up") {
      if (dy >= -6) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    // Weight perpendicular drift so rows/columns feel crisp and predictable
    const score = primary + secondary * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (best) return best;

  // Wrap smoothly when moving past an edge
  const idx = items.indexOf(current);
  if (dir === "down" || dir === "right") {
    return items[(idx + 1) % items.length];
  }
  return items[(idx - 1 + items.length) % items.length];
}

function isTextInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return type !== "range" && type !== "button" && type !== "checkbox";
  }
  return false;
}

export function useMenuNav({
  enabled,
  onMove,
  onConfirm,
  onBack,
  onStart,
}: MenuNavOptions): void {
  useEffect(() => {
    if (!enabled) return;

    const focusElement = (el: HTMLElement | null) => {
      if (!el) return;
      el.focus({ preventScroll: false });
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      onMove?.();
    };

    const move = (dir: Direction) => {
      const active = document.activeElement as HTMLElement | null;
      // If focused on a range slider, left/right adjusts its value
      if (
        active &&
        active.tagName === "INPUT" &&
        (active as HTMLInputElement).type === "range" &&
        (dir === "left" || dir === "right")
      ) {
        const input = active as HTMLInputElement;
        const step = Number(input.step) || 10;
        const cur = Number(input.value) || 0;
        const next = Math.max(
          Number(input.min) || 0,
          Math.min(Number(input.max) || 100, cur + (dir === "right" ? step : -step))
        );
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )?.set;
        setter?.call(input, String(next));
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        onMove?.();
        return;
      }

      const items = getFocusableElements();
      const next = findNextInDirection(active, dir, items);
      focusElement(next);
    };

    const activateCurrent = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) {
        const items = getFocusableElements();
        focusElement(items[0] ?? null);
        return;
      }
      if (isTextInput(active)) {
        active.blur();
        return;
      }
      onConfirm?.();
      active.click();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement;

      if (e.key === "Escape") {
        if (isTextInput(active)) {
          e.preventDefault();
          active.blur();
          onBack?.();
          return;
        }
        onBack?.();
        return;
      }

      // Let user type freely inside text inputs (only intercept ArrowUp/Down to escape)
      if (isTextInput(active)) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          move("down");
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move("up");
        }
        return;
      }

      if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        move("up");
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        move("down");
      } else if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        move("left");
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        move("right");
      } else if (e.code === "Enter" || e.code === "Space") {
        if (active && active !== document.body && active.tagName !== "INPUT") {
          e.preventDefault();
          activateCurrent();
        }
      }
    };

    // Gamepad polling for Xbox controller menu navigation
    let prevA = false;
    let prevB = false;
    let prevStart = false;
    let heldDir: Direction | null = null;
    let nextRepeatAt = 0;
    let rafId = 0;

    const pollGamepad = (now: number) => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      let pad: Gamepad | null = null;
      for (const p of pads) {
        if (p && p.connected) {
          pad = p;
          break;
        }
      }

      if (pad) {
        const ax = pad.axes[0] ?? 0;
        const ay = pad.axes[1] ?? 0;
        let dir: Direction | null = null;

        if (pad.buttons[12]?.pressed || ay < -0.55) dir = "up";
        else if (pad.buttons[13]?.pressed || ay > 0.55) dir = "down";
        else if (pad.buttons[14]?.pressed || ax < -0.55) dir = "left";
        else if (pad.buttons[15]?.pressed || ax > 0.55) dir = "right";

        if (dir) {
          if (dir !== heldDir) {
            heldDir = dir;
            nextRepeatAt = now + 280;
            move(dir);
          } else if (now >= nextRepeatAt) {
            nextRepeatAt = now + 135;
            move(dir);
          }
        } else {
          heldDir = null;
        }

        const btnA = Boolean(pad.buttons[0]?.pressed);
        const btnB = Boolean(pad.buttons[1]?.pressed);
        const btnStart = Boolean(pad.buttons[9]?.pressed);

        if (btnA && !prevA) {
          activateCurrent();
        }
        if (btnB && !prevB) {
          const active = document.activeElement;
          if (isTextInput(active)) active.blur();
          else onBack?.();
        }
        if (btnStart && !prevStart) {
          onConfirm?.();
          onStart?.();
        }

        prevA = btnA;
        prevB = btnB;
        prevStart = btnStart;
      }

      rafId = requestAnimationFrame(pollGamepad);
    };

    window.addEventListener("keydown", handleKeyDown);
    rafId = requestAnimationFrame(pollGamepad);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      cancelAnimationFrame(rafId);
    };
  }, [enabled, onMove, onConfirm, onBack, onStart]);
}
