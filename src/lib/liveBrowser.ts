/** Existing VPS noVNC endpoints; never proxy credentials through chat. */
export const LIVE_PATHS = {
  hermes: "live-browser",
  openclaw: "live-browser-openclaw",
} as const;
export type LiveAgent = keyof typeof LIVE_PATHS;
export const fullUrl = (p: string) => `/${p}/vnc.html?autoconnect=1&resize=scale&path=${p}/websockify`;
export const thumbUrl = (p: string) => `/${p}/vnc_lite.html?autoconnect=true&reconnect=true&path=${p}/websockify&view_only=true`;
export function liveAgentForModel(model: string): LiveAgent | null {
  if (model === "hermes-agent") return "hermes";
  if (model.startsWith("openclaw:")) return "openclaw";
  return null;
}