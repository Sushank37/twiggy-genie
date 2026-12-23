import { useEffect, useState } from "react";
export function useExpired(expires?: number) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    if (expires === undefined) return;
    const timer = setTimeout(
      () => set(Date.now()),
      Math.max(0, expires - Date.now()) + 20,
    );
    return () => clearTimeout(timer);
  }, [expires]);
  return expires !== undefined && now >= expires;
}
