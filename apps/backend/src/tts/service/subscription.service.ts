import { outboundFetch } from "../../http/proxy.js";

/** 读取 ElevenLabs subscription 中的 IVC 权限（服务端专用）。 */
export async function canUseInstantVoiceCloning(apiKey: string): Promise<boolean | null> {
  const res = await outboundFetch("https://api.elevenlabs.io/v1/user/subscription", {
    headers: {
      "xi-api-key": apiKey,
      Accept: "application/json"
    }
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { can_use_instant_voice_cloning?: boolean };
  if (typeof data.can_use_instant_voice_cloning === "boolean") {
    return data.can_use_instant_voice_cloning;
  }
  return null;
}
