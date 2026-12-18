import { useEffect, useRef } from "react";

type Direction = "up" | "down" | "left" | "right";

interface MenuNavOptions {
  /** Whether menu navigation is active (true in menus, finish podium, drawers) */
  enabled: boolean;
  /** Scope key so we auto-focus [data-nav-default] when a stage/drawer changes */
  scopeKey?: string;
  /** Whether Xbox Menu (☰) and View (⧉) buttons work even while racing */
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
const ACTION_COOLDOWN_MS = 200;

function getNavContainer(): Document | HTMLElement {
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

  return best;
}

function isTextInput(
  el: Element | null
): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return type !== "range" && type !== "button" && type !== "checkbox";
  }
  return false;
}

export function useMenuNav(options: MenuNavOptions): void {
  // Keep latest options in a ref so the polling loop NEVER tears down or
  // wipes prevButton/heldDir state when React re-renders or switches stages.
  const optsRef = useRef<MenuNavOptions>(options);
  optsRef.current = options;

  // Auto-focus default element when switching stage or opening a modal drawer
  useEffect(() => {
    if (!options.enabled) return;
    const timer = window.setTimeout(() => {
      const root = getNavContainer();
      const preferred =
        root.querySelector<HTMLElement>('[data-nav-default="true"]:not(:disabled)') ??
        getNavElements()[0] ??
        null;
      if (preferred && document.activeElement !== preferred) {
        preferred.focus({ preventScroll: true });
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [options.enabled, options.scopeKey]);

  useEffect(() => {
    const onPointerDown = () => optsRef.current.onInputMode?.("pointer");
    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    const focusEl = (el: HTMLElement | null) => {
      if (!el) return;
      el.focus({ preventScroll: false });
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      optsRef.current.onMove?.();
    };

    const move = (dir: Direction) => {
      const o = optsRef.current;
      if (!o.enabled) return;
      const active = document.activeElement as HTMLElement | null;

      if (active && (dir === "left" || dir === "right")) {
        if (o.onRowAdjust?.(dir, active)) {
          o.onMove?.();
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
            o.onMove?.();
          }
          return;
        }
      }

      const items = getNavElements();
      const next = findNextNoWrap(active, dir, items);
      if (next) focusEl(next);
    };

    const activate = () => {
      const o = optsRef.current;
      if (!o.enabled) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        !active ||
        active === document.body ||
        active.getAttribute("data-nav") !== "true"
      ) {
        const items = getNavElements();
        focusEl(items[0] ?? null);
        return;
      }
      if (isTextInput(active)) {
        active.blur();
        return;
      }
      o.onConfirm?.();
      active.click();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const o = optsRef.current;
      const active = document.activeElement;

      if (e.key === "Escape") {
        if (isTextInput(active)) {
          e.preventDefault();
          active.blur();
          return;
        }
        if (o.enabled) {
          e.preventDefault();
          o.onBack?.();
        } else if (o.allowGlobalButtons !== false) {
          e.preventDefault();
          o.onMenu?.();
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

      if (o.allowGlobalButtons !== false && e.code === "KeyM" && !e.repeat && o.enabled) {
        e.preventDefault();
        o.onMenu?.();
        return;
      }

      if (!o.enabled) return;

      if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        o.onInputMode?.("keyboard");
        move("up");
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        o.onInputMode?.("keyboard");
        move("down");
      } else if (e.code === "ArrowLeft" || e.code === "KeyA") {
        e.preventDefault();
        o.onInputMode?.("keyboard");
        move("left");
      } else if (e.code === "ArrowRight" || e.code === "KeyD") {
        e.preventDefault();
        o.onInputMode?.("keyboard");
        move("right");
      } else if (e.code === "Enter" || e.code === "Space") {
        if (
          active &&
          active !== document.body &&
          active.getAttribute("data-nav") === "true"
        ) {
          e.preventDefault();
          o.onInputMode?.("keyboard");
          activate();
        }
      }
    };

    // Persistent edge-detection state (never reset on re-render!)
    // Initialize from currently pressed state so landing on the page mid-press doesn't fire.
    let initialized = false;
    let prevA = false;
    let prevB = false;
    let prevLB = false;
    let prevRB = false;
    let prevView = false;
    let prevMenu = false;
    let heldDir: Direction | null = null;
    let nextRepeatAt = 0;

    let lastBackAt = 0;
    let lastMenuAt = 0;
    let lastViewAt = 0;
    let lastConfirmAt = 0;
    let rafId = 0;

    const poll = (now: number) => {
      const o = optsRef.current;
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
        if (pad.buttons[12]?.pressed || ay < -0.6) dir = "up";
        else if (pad.buttons[13]?.pressed || ay > 0.6) dir = "down";
        else if (pad.buttons[14]?.pressed || ax < -0.6) dir = "left";
        else if (pad.buttons[15]?.pressed || ax > 0.6) dir = "right";

        if (!initialized) {
          initialized = true;
          prevA = btnA;
          prevB = btnB;
          prevLB = btnLB;
          prevRB = btnRB;
          prevView = btnView;
          prevMenu = btnMenu;
          heldDir = dir;
          nextRepeatAt = now + 350;
          rafId = requestAnimationFrame(poll);
          return;
        }

        if (dir || btnA || btnB || btnMenu || btnView || btnLB || btnRB) {
          o.onInputMode?.("gamepad");
        }

        // Global Xbox Menu (☰) & View (⧉) buttons (work even while racing)
        if (o.allowGlobalButtons !== false) {
          if (btnMenu && !prevMenu && now - lastMenuAt >= ACTION_COOLDOWN_MS) {
            lastMenuAt = now;
            o.onMenu?.();
          }
          if (btnView && !prevView && now - lastViewAt >= ACTION_COOLDOWN_MS) {
            lastViewAt = now;
            o.onView?.();
          }
        }

        if (o.enabled) {
          if (dir) {
            if (dir !== heldDir) {
              heldDir = dir;
              nextRepeatAt = now + 300;
              move(dir);
            } else if (now >= nextRepeatAt) {
              nextRepeatAt = now + 150;
              move(dir);
            }
          } else {
            heldDir = null;
          }

          if (btnA && !prevA && now - lastConfirmAt >= ACTION_COOLDOWN_MS) {
            lastConfirmAt = now;
            activate();
          }
          if (btnB && !prevB && now - lastBackAt >= ACTION_COOLDOWN_MS) {
            lastBackAt = now;
            const active = document.activeElement;
            if (isTextInput(active)) active.blur();
            else o.onBack?.();
          }
          if (btnLB && !prevLB) o.onBumper?.("lb");
          if (btnRB && !prevRB) o.onBumper?.("rb");
        } else {
          // Keep heldDir synced while driving so opening a menu doesn't jump immediately
          heldDir = dir;
        }

        prevA = btnA;
        prevB = btnB;
        prevLB = btnLB;
        prevRB = btnRB;
        prevView = btnView;
        prevMenu = btnMenu;
      } else {
        initialized = false;
      }

      rafId = requestAnimationFrame(poll);
    };

    window.addEventListener("keydown", handleKeyDown);
    rafId = requestAnimationFrame(poll);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      cancelAnimationFrame(rafId);
    };
  }, []);
}
