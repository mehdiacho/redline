import { useEffect } from "react";

type Direction = "up" | "down" | "left" | "right";

interface MenuNavOptions {
  /** Whether menu navigation is active (true in menus, finish podium, drawers) */
  enabled: boolean;
  /** Optional scope key so we auto-focus the default [data-nav-default] when a stage/drawer changes */
  scopeKey?: string;
  /** Whether the Xbox Menu (☰) button is allowed to fire even while actively racing */
  allowGlobalButtons?: boolean;
  onInputMode?: (mode: "gamepad" | "keyboard" | "pointer") => void;
  onMove?: () => void;
  onConfirm?: () => void;
  onBack?: () => void;
  onMenu?: () => void;
  onView?: () => void;
  onBumper?: (side: "lb" | "rb") => void;
  onRowAdjust?: (dir: "left" | "right", el: HTMLElement) => boolean;
}

const NAV_SELECTOR = '[data-nav="true"]:not(:disabled):not([aria-hidden="true"])';

function getNavContainer(): Document | HTMLElement {
  // Topmost modal drawer or finish overlay traps navigation cleanly
  const drawer = document.querySelector<HTMLElement>('[data-nav-scope="modal"]');
  if (drawer) return drawer;
  return document;
}

function getNavElements(): HTMLElement[] {
  const root = getNavContainer();
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(NAV_SELECTOR));
  return nodes.filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  });
}

/**
 * Spatial navigation that NEVER wraps/loops at the boundary.
 * Only visits explicit [data-nav="true"] controls inside the active scope.
 */
function findNextNoWrap(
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
      if (dx <= 10) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === "left") {
      if (dx >= -10) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === "down") {
      if (dy <= 10) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else if (dir === "up") {
      if (dy >= -10) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    const score = primary + secondary * 2.6;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  // Explicitly return null at edge (no wrapping/looping!)
  return best;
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
  scopeKey,
  allowGlobalButtons = true,
  onInputMode,
  onMove,
  onConfirm,
  onBack,
  onMenu,
  onView,
  onBumper,
  onRowAdjust,
}: MenuNavOptions): void {
  // Auto-focus default control whenever a new stage or drawer opens (if keyboard/gamepad active)
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      const root = getNavContainer();
      const preferred =
        root.querySelector<HTMLElement>('[data-nav-default="true"]:not(:disabled)') ??
        getNavElements()[0] ??
        null;
      if (preferred && document.activeElement !== preferred) {
        preferred.focus({ preventScroll: true });
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [enabled, scopeKey]);

  useEffect(() => {
    const onPointerDown = () => onInputMode?.("pointer");
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [onInputMode]);

  useEffect(() => {
    const focusEl = (el: HTMLElement | null) => {
      if (!el) return;
      el.focus({ preventScroll: false });
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      onMove?.();
    };

    const move = (dir: Direction) => {
      if (!enabled) return;
      const active = document.activeElement as HTMLElement | null;

      // Allow left/right to directly adjust stepper rows or range sliders
      if (active && (dir === "left" || dir === "right")) {
        if (onRowAdjust?.(dir, active)) {
          onMove?.();
          return;
        }
        if (
          active.tagName === "INPUT" &&
          (active as HTMLInputElement).type === "range"
        ) {
          const input = active as HTMLInputElement;
          const step = Number(input.step) || 10;
          const cur = Number(input.value) || 0;
          const next = Math.max(
            Number(input.min) || 0,
            Math.min(Number(input.max) || 100, cur + (dir === "right" ? step : -step))
          );
          if (next !== cur) {
            const setter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value"
            )?.set;
            setter?.call(input, String(next));
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            onMove?.();
          }
          return;
        }
      }

      const items = getNavElements();
      const next = findNextNoWrap(active, dir, items);
      if (next) focusEl(next);
    };

    const activate = () => {
      if (!enabled) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active.getAttribute("data-nav") !== "true") {
        const items = getNavElements();
        focusEl(items[0] ?? null);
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
          return;
        }
        if (enabled) {
          e.preventDefault();
          onBack?.();
        } else if (allowGlobalButtons) {
          e.preventDefault();
          onMenu?.();
        }
        return;
      }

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

      if (allowGlobalButtons && (e.code === "KeyM" || e.code === "F1") && !e.repeat) {
        if (e.code === "KeyM" && enabled) {
          e.preventDefault();
          onMenu?.();
          return;
        }
      }

      if (!enabled) return;

      if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        onInputMode?.("keyboard");
        move("up");
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        onInputMode?.("keyboard");
        move("down");
      } else if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        onInputMode?.("keyboard");
        move("left");
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        onInputMode?.("keyboard");
        move("right");
      } else if (e.code === "Enter" || e.code === "Space") {
        if (active && active !== document.body && active.getAttribute("data-nav") === "true") {
          e.preventDefault();
          onInputMode?.("keyboard");
          activate();
        }
      }
    };

    // Xbox controller Gamepad polling
    let prevA = false;
    let prevB = false;
    let prevLB = false;
    let prevRB = false;
    let prevView = false;
    let prevMenu = false;
    let heldDir: Direction | null = null;
    let nextRepeatAt = 0;
    let rafId = 0;

    const poll = (now: number) => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      let pad: Gamepad | null = null;
      for (const p of pads) {
        if (p && p.connected) {
          pad = p;
          break;
        }
      }

      if (pad) {
        const btnMenu = Boolean(pad.buttons[9]?.pressed); // ☰ Menu
        const btnView = Boolean(pad.buttons[8]?.pressed); // ⧉ View
        const btnA = Boolean(pad.buttons[0]?.pressed);
        const btnB = Boolean(pad.buttons[1]?.pressed);
        const btnLB = Boolean(pad.buttons[4]?.pressed);
        const btnRB = Boolean(pad.buttons[5]?.pressed);

        const ax = pad.axes[0] ?? 0;
        const ay = pad.axes[1] ?? 0;
        let dir: Direction | null = null;
        if (pad.buttons[12]?.pressed || ay < -0.58) dir = "up";
        else if (pad.buttons[13]?.pressed || ay > 0.58) dir = "down";
        else if (pad.buttons[14]?.pressed || ax < -0.58) dir = "left";
        else if (pad.buttons[15]?.pressed || ax > 0.58) dir = "right";

        if (dir || btnA || btnB || btnMenu || btnView || btnLB || btnRB) {
          onInputMode?.("gamepad");
        }

        // Global Xbox Menu (☰) & View (⧉) buttons work even while racing!
        if (allowGlobalButtons) {
          if (btnMenu && !prevMenu) {
            onMenu?.();
          }
          if (btnView && !prevView) {
            onView?.();
          }
        }

        if (enabled) {
          if (dir) {
            if (dir !== heldDir) {
              heldDir = dir;
              nextRepeatAt = now + 290;
              move(dir);
            } else if (now >= nextRepeatAt) {
              nextRepeatAt = now + 135;
              move(dir);
            }
          } else {
            heldDir = null;
          }

          if (btnA && !prevA) activate();
          if (btnB && !prevB) {
            const active = document.activeElement;
            if (isTextInput(active)) active.blur();
            else onBack?.();
          }
          if (btnLB && !prevLB) onBumper?.("lb");
          if (btnRB && !prevRB) onBumper?.("rb");
        }

        prevA = btnA;
        prevB = btnB;
        prevLB = btnLB;
        prevRB = btnRB;
        prevView = btnView;
        prevMenu = btnMenu;
      }

      rafId = requestAnimationFrame(poll);
    };

    window.addEventListener("keydown", handleKeyDown);
    rafId = requestAnimationFrame(poll);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      cancelAnimationFrame(rafId);
    };
  }, [
    enabled,
    allowGlobalButtons,
    onInputMode,
    onMove,
    onConfirm,
    onBack,
    onMenu,
    onView,
    onBumper,
    onRowAdjust,
  ]);
}
