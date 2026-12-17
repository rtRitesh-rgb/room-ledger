import { useEffect } from "react";
import { Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  checkForUpdate,
  dismissUpdate,
  isAndroidApp,
  startAutoChecks,
  startUpdate,
  useUpdateState,
} from "@/lib/appUpdate";

/** Top banner shown in the Android app when a newer APK is published. Mounted once in the root route. */
export function UpdateBanner() {
  const { info } = useUpdateState();
  useEffect(() => (isAndroidApp() ? startAutoChecks() : undefined), []);
  if (!info) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[60] px-3 pt-[max(env(safe-area-inset-top),0.5rem)]">
      <div className="panel mx-auto flex max-w-xl items-center gap-3 p-3 shadow-lift">
        <span className="bg-grad-primary grid size-10 shrink-0 place-items-center rounded-xl text-white">
          <Download className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">Update available · v{info.version}</p>
          {info.notes ? <p className="line-clamp-2 text-xs text-muted-foreground">{info.notes}</p> : null}
        </div>
        {!info.required ? (
          <Button variant="ghost" size="sm" onClick={dismissUpdate}>
            Later
          </Button>
        ) : null}
        <Button size="sm" onClick={() => startUpdate(info)}>
          Update
        </Button>
      </div>
    </div>
  );
}

/** Settings card: shows the installed version and lets people check manually. Only appears in the Android app. */
export function UpdateCheckCard() {
  const { installed, checking } = useUpdateState();
  if (!isAndroidApp()) return null;
  const check = async () => {
    const r = await checkForUpdate(true);
    if (r === "latest") toast.success("You're on the latest version");
    else if (r === "error") toast.error("Couldn't check for updates. Try again later.");
  };
  return (
    <section className="panel space-y-3 p-4">
      <h2 className="font-bold">App updates</h2>
      <p className="text-xs text-muted-foreground">
        Version {installed.version} (build {installed.build})
      </p>
      <Button variant="outline" className="h-11 gap-2" disabled={checking} onClick={() => void check()}>
        <RefreshCw className={checking ? "size-4 animate-spin" : "size-4"} aria-hidden />
        {checking ? "Checking…" : "Check for updates"}
      </Button>
    </section>
  );
}
