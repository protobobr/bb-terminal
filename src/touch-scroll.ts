// What: touch-drag and momentum scrolling for xterm.js v6 on mobile devices.
//
// Why: @xterm/xterm 6.x replaced native .xterm-viewport scrolling with VS Code's
// SmoothScrollableElement, which listens for mouse wheel and scrollbar drag but
// does not wire touch gestures to the terminal viewport. Without this adapter,
// swiping vertically inside a terminal on mobile does nothing.
//
// Design notes:
// - Does NOT preventDefault on touchstart so taps still focus xterm's textarea
//   and open the mobile keyboard, and links remain clickable.
// - Locks to vertical drag only after crossing DRAG_SLOP_PX with |dy| > |dx|,
//   leaving horizontal swipes (e.g. bb's mobile sidebar drawer) untouched.
// - Cancels dragging on multi-touch so pinch/zoom gestures are not hijacked.

const DRAG_SLOP_PX = 8;
const MIN_INERTIA_VELOCITY = 0.08; // px/ms
const DECELERATION_TAU_MS = 280;
const MAX_VELOCITY = 4.0; // px/ms

/**
 * Convert accumulated vertical finger displacement (px, positive = finger moved
 * down) into whole terminal lines to pass to `term.scrollLines(lines)` and the
 * leftover sub-line pixel remainder.
 *
 * Natural touch scrolling: dragging finger down reveals older scrollback
 * (negative lines); dragging finger up moves toward newer output (positive).
 */
export function consumeScrollPixels(
  accumulatedPx: number,
  lineHeightPx: number,
): { lines: number; remainderPx: number } {
  const height = lineHeightPx > 0 ? lineHeightPx : 16;
  const whole = Math.trunc(accumulatedPx / height);
  if (whole === 0) return { lines: 0, remainderPx: accumulatedPx };
  return {
    lines: -whole,
    remainderPx: accumulatedPx - whole * height,
  };
}

/**
 * Attach vertical touch scrolling with momentum to a terminal container.
 * Returns a teardown function that removes listeners and cancels inertia.
 */
export function attachTouchScroll(
  element: HTMLElement,
  getLineHeight: () => number,
  scrollLines: (lines: number) => void,
): () => void {
  let active = false;
  let locked: "none" | "vertical" | "horizontal" = "none";
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0; // px/ms (positive = finger moving down)
  let remainderPx = 0;
  let rafId = 0;

  const stopInertia = () => {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const applyDelta = (deltaY: number) => {
    const next = consumeScrollPixels(remainderPx + deltaY, getLineHeight());
    remainderPx = next.remainderPx;
    if (next.lines !== 0) scrollLines(next.lines);
  };

  const startInertia = (initialVelocity: number) => {
    stopInertia();
    let v = Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, initialVelocity));
    if (Math.abs(v) < MIN_INERTIA_VELOCITY) return;
    let prev = performance.now();

    const step = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - prev));
      prev = now;
      if (dt > 0) {
        applyDelta(v * dt);
        v *= Math.exp(-dt / DECELERATION_TAU_MS);
      }
      if (Math.abs(v) >= MIN_INERTIA_VELOCITY) {
        rafId = requestAnimationFrame(step);
      } else {
        rafId = 0;
        remainderPx = 0;
      }
    };
    rafId = requestAnimationFrame(step);
  };

  const onTouchStart = (event: TouchEvent) => {
    stopInertia();
    if (event.touches.length !== 1) {
      active = false;
      locked = "none";
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    active = true;
    locked = "none";
    startX = touch.clientX;
    startY = touch.clientY;
    lastY = touch.clientY;
    lastTime = event.timeStamp || performance.now();
    velocity = 0;
    remainderPx = 0;
  };

  const onTouchMove = (event: TouchEvent) => {
    if (!active || event.touches.length !== 1) {
      active = false;
      locked = "none";
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;

    if (locked === "horizontal") return;

    if (locked === "none") {
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < DRAG_SLOP_PX && Math.abs(dy) < DRAG_SLOP_PX) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        locked = "horizontal";
        return;
      }
      locked = "vertical";
      // Reset anchor so the initial slop doesn't cause a sudden jump.
      lastY = touch.clientY;
      lastTime = event.timeStamp || performance.now();
      event.preventDefault();
      return;
    }

    event.preventDefault();
    const now = event.timeStamp || performance.now();
    const dy = touch.clientY - lastY;
    const dt = now - lastTime;
    lastY = touch.clientY;
    lastTime = now;

    if (dt > 0) {
      const instant = dy / dt;
      // Exponential smoothing prevents a single noisy sample from spiking inertia.
      velocity = velocity === 0 ? instant : velocity * 0.4 + instant * 0.6;
    }
    applyDelta(dy);
  };

  const onTouchEnd = (event: TouchEvent) => {
    if (!active) return;
    const wasVertical = locked === "vertical";
    const now = event.timeStamp || performance.now();
    const stale = now - lastTime > 100;
    active = false;
    locked = "none";
    if (wasVertical && !stale) {
      startInertia(velocity);
    } else {
      remainderPx = 0;
    }
  };

  const onTouchCancel = () => {
    active = false;
    locked = "none";
    remainderPx = 0;
    stopInertia();
  };

  element.addEventListener("touchstart", onTouchStart, { passive: true });
  element.addEventListener("touchmove", onTouchMove, { passive: false });
  element.addEventListener("touchend", onTouchEnd, { passive: true });
  element.addEventListener("touchcancel", onTouchCancel, { passive: true });

  return () => {
    stopInertia();
    element.removeEventListener("touchstart", onTouchStart);
    element.removeEventListener("touchmove", onTouchMove);
    element.removeEventListener("touchend", onTouchEnd);
    element.removeEventListener("touchcancel", onTouchCancel);
  };
}
