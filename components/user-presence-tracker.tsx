"use client";
import { useEffect } from "react";
import { getBrowserSupabase } from "@/lib/supabase-browser";

function getDeviceLabel() {
  const ua = navigator.userAgent;
  const device = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))
    ? "Tablet"
    : /iPhone|iPod/i.test(ua)
      ? "iPhone"
      : /Android/i.test(ua)
        ? "Android phone"
        : /Windows/i.test(ua)
          ? "Windows PC"
          : /Macintosh|Mac OS/i.test(ua)
            ? "Mac"
            : /Linux/i.test(ua)
              ? "Linux PC"
              : "Other device";
  const browser = /Edg\//i.test(ua) ? "Edge"
    : /SamsungBrowser/i.test(ua) ? "Samsung Internet"
      : /OPR\//i.test(ua) ? "Opera"
        : /Firefox\//i.test(ua) ? "Firefox"
          : /Chrome\//i.test(ua) ? "Chrome"
            : /Safari\//i.test(ua) ? "Safari"
              : "Browser";
  return `${device} · ${browser}`;
}

export function UserPresenceTracker() {
  useEffect(() => {
    const sb = getBrowserSupabase();
    if (!sb) return;
    let disposed = false;
    let userId: string | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    const deviceLabel = getDeviceLabel();

    const publish = async (online: boolean) => {
      if (!userId || disposed) return;
      const result = await sb.from("hub_user_presence").upsert({
        user_id: userId,
        is_online: online,
        last_seen: new Date().toISOString(),
        device_label: deviceLabel,
      }, { onConflict: "user_id" });
      if (result.error && process.env.NODE_ENV !== "production") {
        console.warn("Presence update unavailable:", result.error.message);
      }
    };

    const start = async () => {
      const { data } = await sb.auth.getUser();
      if (disposed) return;
      userId = data.user?.id ?? null;
      if (!userId) {
        if (timer) clearInterval(timer);
        timer = null;
        return;
      }
      await publish(true);
      if (timer) clearInterval(timer);
      timer = setInterval(() => { void publish(true); }, 30_000);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") void publish(true);
    };
    const onPageHide = () => { void publish(false); };

    void start();
    const { data: authListener } = sb.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => {
        const nextUserId = session?.user?.id ?? null;
        if (userId && userId !== nextUserId) void publish(false);
        userId = nextUserId;
        if (!userId) {
          if (timer) clearInterval(timer);
          timer = null;
          return;
        }
        void publish(true);
        if (timer) clearInterval(timer);
        timer = setInterval(() => { void publish(true); }, 30_000);
      }, 0);
    });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      authListener.subscription.unsubscribe();
      if (userId) {
        void sb.from("hub_user_presence").update({
          is_online: false,
          last_seen: new Date().toISOString(),
        }).eq("user_id", userId);
      }
    };
  }, []);

  return null;
}
