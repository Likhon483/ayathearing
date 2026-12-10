"use client";

import { useEffect, useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "ayat_pwa_install_dismissed";

export function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIosMobile, setIsIosMobile] = useState(false);
  const [isStandalone, setIsStandalone] = useState(true);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      nav.standalone === true;
    setIsStandalone(standalone);

    let wasDismissed = false;
    try {
      wasDismissed = window.localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      wasDismissed = false;
    }
    setDismissed(wasDismissed);

    if (standalone || wasDismissed) return;

    const ua = window.navigator.userAgent || "";
    const ios = /iphone|ipad|ipod/i.test(ua);
    const isMobileViewport = window.innerWidth < 1024 || ios || /android/i.test(ua);
    if (ios && isMobileViewport) {
      setIsIosMobile(true);
    }

    function handleBeforeInstall(event: Event) {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    }

    function handleAppInstalled() {
      setDeferredPrompt(null);
      setIsStandalone(true);
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  if (isStandalone || dismissed) return null;
  if (!deferredPrompt && !isIosMobile) return null;

  function handleDismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore storage errors
    }
  }

  async function handleInstallClick() {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
        setIsStandalone(true);
      }
    } catch {
      // ignore prompt cancellation errors
    }
  }

  return (
    <div className="border-t border-white/10 bg-[#0D2B40] px-4 py-2 text-white sm:px-6">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#0F766E] text-[#F5B735]">
            <Smartphone className="h-3.5 w-3.5" />
          </span>
          {deferredPrompt ? (
            <span className="truncate font-semibold text-[#E2F1F8]">
              Install AYAT Admin on your phone for instant full-screen access
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-1 text-[#E2F1F8]">
              <span className="font-semibold">Install Mobile App:</span>
              <span>Tap</span>
              <Share className="inline h-3.5 w-3.5 text-[#F5B735]" />
              <span>Share &rarr;</span>
              <span className="font-bold text-white">Add to Home Screen</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {deferredPrompt && (
            <button
              type="button"
              onClick={() => void handleInstallClick()}
              className="inline-flex items-center gap-1 rounded-lg bg-[#F5B735] px-2.5 py-1 text-[11px] font-extrabold text-[#10334B] shadow-xs transition hover:bg-[#ffc654]"
            >
              <Download className="h-3 w-3" />
              <span>Install App</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
            className="rounded-md p-1 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
