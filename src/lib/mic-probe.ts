import { ApiError } from "@/lib/api";

/**
 * Opens the microphone for real, checks that the audio stream is usable, and ALWAYS closes it again before returning.
 * Run before anything that costs money (server session, ElevenLabs call): a missing, busy or blocked microphone is
 * reported with a clear message and nothing is reserved or billed. Having the permission is not enough; the stream
 * itself has to open. The stream is released before this resolves, so the SDK (WebRTC or WebSocket) opens its own
 * stream afterwards and is not affected.
 */
const MUTED_GRACE_MS = 500;

const PERMISSION = "אין הרשאת מיקרופון. אשר אותה בהגדרות הדפדפן ונסה שוב.";
const NOT_FOUND = "לא נמצא מיקרופון במכשיר. חבר מיקרופון או אוזניות ונסה שוב.";
const BUSY = "המיקרופון תפוס או לא זמין. ייתכן שאפליקציה אחרת משתמשת בו. סגור אותה ונסה שוב.";
const ABORTED = "פתיחת המיקרופון הופסקה. נסה שוב.";
const DEAD = "המיקרופון נותק או הפסיק לשדר. בדוק את החיבור ונסה שוב.";
const MUTED = "המיקרופון מושתק או חסום במכשיר. בטל את ההשתקה ונסה שוב.";
const OTHER = "לא ניתן לפתוח את המיקרופון. נסה שוב.";

export function micErrorMessage(e: unknown): string {
  const name =
    e instanceof Error || (typeof e === "object" && e !== null && "name" in e)
      ? String((e as { name?: unknown }).name)
      : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError")
    return PERMISSION;
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "OverconstrainedError"
  )
    return NOT_FOUND;
  if (name === "NotReadableError" || name === "TrackStartError") return BUSY;
  if (name === "AbortError") return ABORTED;
  return OTHER;
}

function waitUnmuted(track: MediaStreamTrack): Promise<boolean> {
  if (!track.muted) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      track.removeEventListener?.("unmute", onUnmute);
      resolve(ok);
    };
    const onUnmute = () => done(true);
    const timer = setTimeout(() => done(!track.muted), MUTED_GRACE_MS);
    track.addEventListener?.("unmute", onUnmute);
  });
}

export async function probeMicrophone(): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new ApiError("הדפדפן לא תומך במיקרופון.");
  let state: string | null = null;
  try {
    state =
      (await navigator.permissions?.query({ name: "microphone" as PermissionName }))?.state ?? null;
  } catch {
    state = null;
  }
  if (state === "denied") throw new ApiError(PERMISSION);
  let stream: MediaStream | null = null;
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      throw new ApiError(micErrorMessage(e));
    }
    const tracks = stream.getAudioTracks?.() ?? stream.getTracks();
    if (tracks.length === 0) throw new ApiError(NOT_FOUND);
    for (const t of tracks) if (t.readyState === "ended") throw new ApiError(DEAD);
    const live = await Promise.all(tracks.map(waitUnmuted));
    if (!live.some(Boolean)) throw new ApiError(MUTED);
    for (const t of tracks) if (t.readyState === "ended") throw new ApiError(DEAD); // may have dropped during the grace wait
  } finally {
    try {
      stream?.getTracks().forEach((t) => t.stop());
    } catch {
      /* already stopped */
    }
  }
}
