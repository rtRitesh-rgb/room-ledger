import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { APP_BUILD, APP_VERSION } from "./appVersion";

/**
 * APK update check. `version.json` (published by scripts/publish-update.mjs after the APK upload succeeded) is
 * compared with the build number of the INSTALLED APK. Newer → the banner shows. The APK loads the deployed site,
 * so APP_BUILD in this bundle is the website's build, not the phone's; the real installed build comes from Android.
 */
export type VersionInfo = { build: number; version: string; apkUrl: string; notes: string; required: boolean };
export type CheckResult = "available" | "latest" | "error" | "unsupported";

type State = { info: VersionInfo | null; checking: boolean; installed: { build: number; version: string } };

const DISMISS_KEY = "rl.update.dismissed";
const MIN_GAP_MS = 30_000;

let state: State = { info: null, checking: false, installed: { build: APP_BUILD, version: APP_VERSION } };
const listeners = new Set<() => void>();
const setState = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const isAndroidApp = () => typeof window !== "undefined" && Capacitor.getPlatform() === "android";

export function useUpdateState(): State {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function versionJsonUrl(): string | null {
  const explicit = import.meta.env["VITE_UPDATE_URL"] as string | undefined;
  if (explicit) return explicit;
  const base = import.meta.env["VITE_RECEIPTS_SUPABASE_URL"] as string | undefined;
  return base ? `${base.replace(/\/$/, "")}/storage/v1/object/public/app-updates/version.json` : null;
}

export function parseVersionInfo(raw: unknown): VersionInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const build = Number(r["build"]);
  const apkUrl = r["apkUrl"];
  if (!Number.isFinite(build) || build <= 0 || typeof apkUrl !== "string" || !/^https:\/\//.test(apkUrl)) return null;
  return {
    build,
    version: typeof r["version"] === "string" ? r["version"] : String(build),
    apkUrl,
    notes: typeof r["notes"] === "string" ? r["notes"] : "",
    required: r["required"] === true,
  };
}

/** 49 vs 49 → false, 49 vs 50 → true, 51 vs 50 → false (an older release is ignored). */
export const isNewerBuild = (serverBuild: number, installedBuild: number) => serverBuild > installedBuild;

async function readInstalled() {
  try {
    const i = await App.getInfo();
    const build = Number(i.build);
    if (Number.isFinite(build) && build > 0) return { build, version: i.version };
  } catch {
    /* fall back to the bundle's own numbers */
  }
  return { build: APP_BUILD, version: APP_VERSION };
}

function dismissedBuild(): number {
  try {
    return Number(localStorage.getItem(DISMISS_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** `manual` (Settings → Check for updates) ignores a previous "Later". */
export async function checkForUpdate(manual = false): Promise<CheckResult> {
  if (!isAndroidApp()) return "unsupported";
  const url = versionJsonUrl();
  if (!url) return "error";
  setState({ checking: true });
  try {
    const installed = await readInstalled();
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`version.json ${res.status}`);
    const info = parseVersionInfo(await res.json());
    if (!info) throw new Error("bad version.json");
    if (!isNewerBuild(info.build, installed.build)) {
      setState({ info: null, installed, checking: false });
      return "latest";
    }
    const hidden = !manual && !info.required && dismissedBuild() >= info.build;
    setState({ info: hidden ? null : info, installed, checking: false });
    return "available";
  } catch {
    setState({ checking: false });
    return "error";
  }
}

/** "Later": remember this build so the banner stays away until an even newer release is published. */
export function dismissUpdate() {
  if (state.info && !state.info.required) {
    try {
      localStorage.setItem(DISMISS_KEY, String(state.info.build));
    } catch {
      /* storage unavailable: banner returns next launch */
    }
  }
  setState({ info: null });
}

/** Hands the APK link to Android, which downloads it and asks the user to confirm the install. */
export function startUpdate(info: VersionInfo) {
  window.location.assign(info.apkUrl);
}

/** Checks when the app opens and every time it returns to the foreground. */
export function startAutoChecks(): () => void {
  let last = 0;
  const run = () => {
    if (Date.now() - last < MIN_GAP_MS) return;
    last = Date.now();
    void checkForUpdate(false);
  };
  run();
  const onVisible = () => document.visibilityState === "visible" && run();
  document.addEventListener("visibilitychange", onVisible);
  const handle = App.addListener("appStateChange", (s) => s.isActive && run());
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    void handle.then((h) => h.remove());
  };
}
