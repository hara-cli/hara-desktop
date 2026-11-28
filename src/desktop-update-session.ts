import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type UpdateEntry = "workspace" | "lab" | "legacy";
export interface DesktopVersionInfo {
  desktop: string; engine: string; channel: string; arch: string;
  isolatedCandidate?: boolean; isolatedDevelopment?: boolean;
  entry?: UpdateEntry | null; publicUpdatesAllowed?: boolean; menuGeneration?: number | null;
}

export type UpdateAvailability = "loading" | "ready" | "unavailable" | "failed";
interface VersionResult {
  info: DesktopVersionInfo | null;
  availability: UpdateAvailability;
}

export function desktopVersionResult(info: DesktopVersionInfo, entry: UpdateEntry): VersionResult {
  if (!info || typeof info.desktop !== "string" ||
      !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(info.desktop)) {
    return { info: null, availability: "failed" };
  }
  const allowed = entry !== "lab" && info.entry === entry && info.publicUpdatesAllowed === true &&
    !info.isolatedDevelopment && !info.isolatedCandidate;
  return { info, availability: allowed ? "ready" : "unavailable" };
}

export function useDesktopVersion(entry: UpdateEntry) {
  const native = isTauri();
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<(VersionResult & { request: number; entry: UpdateEntry }) | null>(null);
  const retry = useCallback(() => setRequest(value => value + 1), []);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void invoke<DesktopVersionInfo>("desktop_update_info").then(info => {
      if (active) setResult({ ...desktopVersionResult(info, entry), request, entry });
    }).catch(() => {
      if (active) setResult({ info: null, availability: "failed", request, entry });
    });
    return () => { active = false; };
  }, [entry, native, request]);
  const current = result?.request === request && result.entry === entry ? result : null;
  return { info: current?.info ?? null, availability: current?.availability ?? (native ? "loading" : "unavailable"), retry };
}

interface MenuRegistration { generation: number; sequence: number }
let menuSequence = 0;

export function useDesktopUpdateMenu(
  info: DesktopVersionInfo | null, enabled: boolean, locale: "en" | "zh-Hans" | "zh-Hant", onCheck: () => void,
) {
  const handler = useRef(onCheck);
  useEffect(() => { handler.current = onCheck; }, [onCheck]);
  const generation = info?.menuGeneration;
  useEffect(() => {
    if (!isTauri() || generation == null) return;
    const sync = (sequence: number, enabled: boolean) =>
      invoke("desktop_update_menu_ready", { generation, sequence, enabled, locale }).catch(() => {});
    const sequence = ++menuSequence;
    if (!enabled) {
      void sync(sequence, false);
      return;
    }
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<MenuRegistration>("hara-check-for-updates", ({ payload }) => {
      if (active && payload?.generation === generation && payload.sequence === sequence) handler.current();
    }, { target: { kind: "WebviewWindow", label: "main" } }).then(stop => {
      if (!active) { void Promise.resolve(stop()).catch(() => {}); return; }
      unlisten = stop;
      void sync(sequence, true);
    }).catch(() => {});
    return () => {
      active = false;
      if (unlisten) void Promise.resolve(unlisten()).catch(() => {});
      void sync(++menuSequence, false);
    };
  }, [enabled, generation, locale]);
}
