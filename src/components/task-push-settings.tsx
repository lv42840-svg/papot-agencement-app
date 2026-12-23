"use client";

import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";

type State = { publicKey: string | null; active: boolean };

function keyBytes(key: string) {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (c) =>
    c.charCodeAt(0),
  );
}

function sameKey(subscription: PushSubscription, key: Uint8Array) {
  const saved = subscription.options.applicationServerKey;
  if (!saved) return false;
  const bytes = new Uint8Array(saved);
  return bytes.length === key.length && bytes.every((value, index) => value === key[index]);
}

export function TaskPushSettings() {
  const [config, setConfig] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [support, setSupport] = useState<"ready" | "install" | "unsupported">("unsupported");

  useEffect(() => {
    const controller = new AbortController();
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone =
      matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    if (ios && !standalone) setSupport("install");
    else if ("Notification" in window && "PushManager" in window && "serviceWorker" in navigator) {
      setSupport("ready");
    }

    void fetch("/api/task-push", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const state = (await response.json()) as State;
        if (state.active && "serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const subscription =
            reg && "pushManager" in reg ? await reg.pushManager.getSubscription() : null;
          state.active = Boolean(subscription && window.Notification?.permission === "granted");
        }
        if (!controller.signal.aborted) setConfig(state);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function toggle() {
    if (!config?.publicKey || busy) return;
    setBusy(true);
    setError("");
    try {
      if (config.active) {
        const response = await fetch("/api/task-push", { method: "DELETE" });
        if (!response.ok) throw new Error("Impossible de désactiver les notifications.");
        setConfig({ ...config, active: false });
        const reg = await navigator.serviceWorker.getRegistration();
        const subscription = await reg?.pushManager.getSubscription();
        await subscription?.unsubscribe().catch(() => undefined);
        return;
      }

      // iOS requires the permission prompt to follow a direct tap, before any
      // awaited network or service-worker work.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Autorise les notifications de Papot dans les réglages de l’appareil.");
      }
      const registration = await navigator.serviceWorker.register("/sw.js");
      await registration.update().catch(() => undefined);
      const ready = await navigator.serviceWorker.ready;
      const key = keyBytes(config.publicKey);
      let subscription = await ready.pushManager.getSubscription();
      if (subscription && !sameKey(subscription, key)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await ready.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
      const response = await fetch("/api/task-push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error("Impossible d’enregistrer cet appareil dans Papot.");
      setConfig({ ...config, active: true });
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name === "Error"
          ? cause.message
          : "Notifications indisponibles sur cet appareil.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!config?.publicKey) return null;
  if (support === "install") {
    return (
      <p className="muted">
        Pour recevoir les alertes sur iPhone, ouvre Papot depuis son icône sur l’écran d’accueil.
      </p>
    );
  }
  if (support === "unsupported") return null;
  return (
    <div>
      <button
        type="button"
        className="taskRefreshButton"
        onClick={() => void toggle()}
        disabled={busy}
      >
        {config.active ? <BellOff size={15} /> : <Bell size={15} />}
        {busy
          ? "Un instant…"
          : config.active
            ? "Désactiver les notifications"
            : "Activer les notifications"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
