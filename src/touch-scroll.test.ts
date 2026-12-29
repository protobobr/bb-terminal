// What: unit tests for src/touch-scroll.ts. Run with `npm test` (node --test).
import assert from "node:assert/strict";
import { test } from "node:test";
import { attachTouchScroll, consumeScrollPixels } from "./touch-scroll.ts";

test("consumeScrollPixels converts natural vertical drag into terminal lines", () => {
  // Finger moves down (+40px with 16px lines) -> scroll UP into scrollback (-2 lines, +8px left)
  assert.deepEqual(consumeScrollPixels(40, 16), { lines: -2, remainderPx: 8 });
  // Finger moves up (-35px with 16px lines) -> scroll DOWN toward bottom (+2 lines, -3px left)
  assert.deepEqual(consumeScrollPixels(-35, 16), { lines: 2, remainderPx: -3 });
  // Sub-line movement accumulates without scrolling
  assert.deepEqual(consumeScrollPixels(12, 16), { lines: 0, remainderPx: 12 });
  // Zero/invalid lineHeight falls back to 16px instead of dividing by zero
  assert.deepEqual(consumeScrollPixels(32, 0), { lines: -2, remainderPx: 0 });
});

function createFakeTarget() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    addEventListener(type: string, fn: (e: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: Record<string, unknown>) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
}

function touchEvent(touches: Array<{ clientX: number; clientY: number }>, timeStamp: number) {
  let prevented = false;
  return {
    touches,
    timeStamp,
    preventDefault() {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  };
}

test("attachTouchScroll scrolls on vertical drag, ignores taps and horizontal swipes", () => {
  const target = createFakeTarget();
  const scrolled: number[] = [];
  const dispose = attachTouchScroll(
    target as unknown as HTMLElement,
    () => 16,
    (lines) => scrolled.push(lines),
  );

  // 1. Simple tap: no scroll, no preventDefault
  const tapStart = touchEvent([{ clientX: 50, clientY: 100 }], 0);
  const tapMove = touchEvent([{ clientX: 51, clientY: 102 }], 20);
  const tapEnd = touchEvent([], 50);
  target.dispatch("touchstart", tapStart);
  target.dispatch("touchmove", tapMove);
  target.dispatch("touchend", tapEnd);
  assert.deepEqual(scrolled, []);
  assert.equal(tapMove.defaultPrevented, false);

  // 2. Horizontal swipe: no scroll, no preventDefault (leaves sidebar swipe alone)
  target.dispatch("touchstart", touchEvent([{ clientX: 20, clientY: 100 }], 100));
  const horizMove1 = touchEvent([{ clientX: 50, clientY: 102 }], 120);
  const horizMove2 = touchEvent([{ clientX: 90, clientY: 140 }], 140);
  target.dispatch("touchmove", horizMove1);
  target.dispatch("touchmove", horizMove2);
  target.dispatch("touchend", touchEvent([], 160));
  assert.deepEqual(scrolled, []);
  assert.equal(horizMove1.defaultPrevented, false);
  assert.equal(horizMove2.defaultPrevented, false);

  // 3. Vertical swipe down: locks vertical, calls preventDefault, scrolls up (negative lines)
  target.dispatch("touchstart", touchEvent([{ clientX: 50, clientY: 100 }], 200));
  const lockMove = touchEvent([{ clientX: 50, clientY: 112 }], 216);
  const dragMove = touchEvent([{ clientX: 50, clientY: 148 }], 232); // +36px -> -2 lines
  target.dispatch("touchmove", lockMove);
  target.dispatch("touchmove", dragMove);
  target.dispatch("touchcancel", touchEvent([], 240));
  assert.equal(lockMove.defaultPrevented, true);
  assert.equal(dragMove.defaultPrevented, true);
  assert.deepEqual(scrolled, [-2]);

  dispose();
});
