import { useEffect, useState, useSyncExternalStore } from "react";
import {
  estimate,
  localTime,
  minute,
  postedHours,
  timeLabel,
} from "@twiggy/contracts/options";
import { serverNow } from "./client";

// Only mounted estimates subscribe. One minute boundary timer for the entire page.
let snapshot = serverNow();
let timer: number | undefined;
const listeners = new Set<() => void>();
function sync() {
  window.clearTimeout(timer);
  snapshot = serverNow();
  listeners.forEach((fn) => fn());
  if (!document.hidden)
    timer = window.setTimeout(sync, minute - (snapshot % minute) + 10);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
    }
  };
}
export function usePeriod() {
  const [local, set] = useState(() => localTime(serverNow()));
  useEffect(() => {
    let id: number;
    const check = () => {
      window.clearTimeout(id);
      const value = localTime(serverNow());
      set(value);
      id = window.setTimeout(
        check,
        Math.min(value.boundary, value.start + 1440 * minute) - value.at + 50,
      );
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return local;
}
export function byLabel(deadline: string, now = serverNow()) {
  const n = Date.parse(deadline);
  const before = n % minute === minute - 1;
  return (
    (before ? "Before " : "By ") + timeLabel(n + Number(before), now) + " IST"
  );
}
export function Arrival({
  eta,
  deadline,
  hours,
  compact,
}: {
  eta: number;
  deadline?: string;
  hours?: string;
  compact?: boolean;
}) {
  const now = useSyncExternalStore(subscribe, () => snapshot);
  const { arrival, margin, fits } = estimate(eta, deadline, now);
  const posted = hours && postedHours(hours, now);
  return (
    <small style={{ display: "block", lineHeight: 1.5 }}>
      Around {timeLabel(arrival, now)} IST
      {deadline && margin !== undefined && (
        <>
          {!compact && <> · {byLabel(deadline, now)}</>}
          {" · "}
          {!fits ? (
            <b>Outside your window</b>
          ) : margin < 5 ? (
            "Tight window"
          ) : (
            "~" + Math.round(margin) + " min before your deadline"
          )}
        </>
      )}
      {hours && posted && (
        <>
          <br />
          Posted hours {hours} IST
          {posted.closingSoon
            ? " · Near scheduled close"
            : !posted.within
              ? " · Outside posted hours"
              : ""}
          . Catalogue marked open at search.
        </>
      )}
    </small>
  );
}
