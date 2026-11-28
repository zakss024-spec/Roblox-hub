"use client";
import { useEffect } from "react";
import { getBrowserSupabase } from "@/lib/supabase-browser";

type UserAgentDataLike = {
  model?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }>;
};

function getDeviceCategory(ua: string) {
  return /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))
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
}

function getBrowserName(ua: string) {
  return /Edg\//i.test(ua) ? "Edge"
    : /SamsungBrowser/i.test(ua) ? "Samsung Internet"
      : /OPR\//i.test(ua) ? "Opera"
        : /Firefox\//i.test(ua) ? "Firefox"
          : /Chrome\//i.test(ua) ? "Chrome"
            : /Safari\//i.test(ua) ? "Safari"
              : "Browser";
}

function cleanModel(value?: string) {
  const model = value?.trim().replace(/\s+Build\/.*$/i, "").replace(/[()]/g, "");
  if (!model || /^(unknown|android|mobile|tablet|phone|arm|x86|wv)$/i.test(model)) return "";
  return model.slice(0, 70);
}

function modelFromUserAgent(ua: string) {
  if (!/Android/i.test(ua)) return "";
  const match = ua.match(/Android\s[^;]+;\s*([^;)]+)/i);
  return cleanModel(match?.[1]?.replace(/\s+Build\/.*$/i, ""));
}

async function getDeviceLabel() {
  const ua = navigator.userAgent;
  const device = getDeviceCategory(ua);
  const browser = getBrowserName(ua);
  let model = "";

  // Chromium-based browsers may provide a model through User-Agent Client Hints.
  try {
    const uaData = (navigator as Navigator & { userAgentData?: UserAgentDataLike }).userAgentData;
    model = cleanModel(uaData?.model);
    if (!model && uaData?.getHighEntropyValues) {
      const hints = await uaData.getHighEntropyValues(["model"]);
      model = cleanModel(hints.model);
    }
  } catch {
    // Client hints can be unavailable or blocked by browser privacy settings.
  }

  // Fallback for Android browsers that still include the model in their UA string.
  if (!model) model = modelFromUserAgent(ua);

  return model
    ? `${device} · ${model} · ${browser}`
    : `${device} · ${browser}`;
}

export function UserPresenceTracker() {
  useEffect(() => {
    const sb = getBrowserSupabase();
    if (!sb) return;
    let disposed = false;
    let userId: string | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let deviceLabel = "Unknown device";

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
      deviceLabel = await getDeviceLabel();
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
