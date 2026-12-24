import type { RequestHandler } from "express";

// Bound work before authentication, conversation claims and SDK timers. The
// queue contains only live Express continuations. Nothing is replayed or cached.
export function admission(
  slots = 2,
  capacity = 12,
  waitMs = 12000,
): RequestHandler {
  let active = 0;
  const waiting = new Set<() => void>();
  return (_req, res, next) => {
    const start = performance.now();
    const busy = () => res.status(503).json({ error: { code: "GENIE_BUSY" } });
    function enter() {
      if (res.destroyed || res.writableEnded) return;
      if (performance.now() - start >= waitMs) {
        busy();
        return;
      }
      active++;
      res.locals.queueMs = performance.now() - start;
      res.once("close", () => {
        active--;
        while (active < slots && waiting.size) waiting.values().next().value!();
      });
      next();
    }
    if (active < slots) return enter();
    if (waiting.size >= capacity) {
      busy();
      return;
    }
    function remove() {
      clearTimeout(timer);
      res.off("close", remove);
      waiting.delete(admit);
    }
    function admit() {
      remove();
      enter();
    }
    const timer = setTimeout(() => {
      remove();
      if (!res.destroyed) busy();
    }, waitMs).unref();
    waiting.add(admit);
    res.once("close", remove);
  };
}
