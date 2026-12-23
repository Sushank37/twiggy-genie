import { useEffect, useRef, useState } from "react";
import { engine, type Engine } from "./capture";

type Status =
  "available" | "downloadable" | "downloading" | "unavailable" | "unknown";
type Report = {
  local: Status;
  browser: Status;
  permission: PermissionState | "unknown";
  brave: boolean;
};
const unknown: Report = {
  local: "unknown",
  browser: "unknown",
  permission: "unknown",
  brave: false,
};
const options = (lang: string, processLocally: boolean) => ({
  langs: [lang],
  processLocally,
});
async function bounded<T>(read: () => Promise<T>, fallback: T, ms = 1600) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<T>((done) => {
        timer = window.setTimeout(() => done(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    window.clearTimeout(timer);
  }
}
export async function inspectLanguage(
  C: Engine | undefined,
  lang: string,
): Promise<Report> {
  const nav = navigator as Navigator & {
    brave?: { isBrave: () => Promise<boolean> };
  };
  async function availability(local: boolean): Promise<Status> {
    if (!C?.available || (local && !("processLocally" in C.prototype)))
      return "unknown";
    const status = await bounded(
      () => C.available!(options(lang, local)),
      "unknown",
    );
    switch (status) {
      case "available":
      case "downloadable":
      case "downloading":
      case "unavailable":
        return status;
      default:
        return "unknown";
    }
  }
  const [local, browser, permission, brave] = await Promise.all([
    availability(true),
    availability(false),
    bounded(
      async () =>
        (
          await navigator.permissions.query({
            name: "microphone" as PermissionName,
          })
        ).state,
      "unknown" as const,
    ),
    bounded(async () => !!(await nav.brave?.isBrave()), false),
  ]);
  return { local, browser, permission, brave };
}

// Probe only while open. Neither an API constructor nor a remote availability hint
// demonstrates that a browser's speech service can process an utterance.
export function useRecognitionOptions(open: boolean, lang: string) {
  const [report, show] = useState<Report & { language: string }>(),
    [refresh, update] = useState(0);
  const [installing, setInstalling] = useState(false),
    [notice, setNotice] = useState("");
  const revision = useRef(0),
    installation = useRef<number | undefined>(undefined);
  const current = report?.language === lang ? report : unknown;
  const C = engine();
  useEffect(() => {
    const id = ++revision.current;
    setInstalling(false);
    setNotice("");
    show(undefined);
    if (!open) return;
    const check = () =>
      void inspectLanguage(C, lang).then((result) => {
        if (revision.current === id) show({ ...result, language: lang });
      });
    check();
    const again = () => {
      if (installation.current !== id) update((n) => n + 1);
    };
    window.addEventListener("focus", again);
    return () => {
      revision.current++;
      window.removeEventListener("focus", again);
    };
  }, [open, lang, refresh, C]);
  async function install() {
    if (!C?.install || installing || current.local !== "downloadable") return;
    const id = revision.current;
    installation.current = id;
    setInstalling(true);
    setNotice("");
    // Invoke directly from the install button to preserve browser user activation.
    const ok = await bounded(
      () => C.install!(options(lang, true)),
      false,
      120000,
    );
    if (id !== revision.current) return;
    const next = await inspectLanguage(C, lang);
    if (id !== revision.current) return;
    installation.current = undefined;
    show({ ...next, language: lang });
    setInstalling(false);
    if (next.local !== "available")
      setNotice(
        ok
          ? "Language pack not ready yet. Check again shortly."
          : "Couldn’t install the language pack. Check browser settings, storage and connection.",
      );
  }
  return {
    ...current,
    installing,
    notice,
    canInstall: !!C?.install,
    install,
    recheck: () => update((n) => n + 1),
  };
}
