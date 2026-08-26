/*
 * WhatsApp 容器 preload：仅暴露「发送翻译」点击通知，不暴露通用 IPC。
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxWaBridge", {
  requestOutboundTranslate: (text?: string) => {
    ipcRenderer.send("hx:wa:outbound-translate-clicked", typeof text === "string" ? { text } : undefined);
  },
  dismissOutboundTranslatePreview: () => {
    ipcRenderer.send("hx:wa:outbound-translate-dismiss");
  },
  refreshOutboundConfirmTheme: () => {
    ipcRenderer.send("hx:wa:outbound-confirm-theme-refresh");
  },
  outboundComposeChanged: (payload: { text: string }) => {
    ipcRenderer.send("hx:wa:outbound-compose-changed", payload);
  },
  outboundConfirmAction: (payload: { type: string; text?: string }) => {
    ipcRenderer.send("hx:outbound-confirm:action", payload);
  },
  requestNativeReplaceAndSend: (text: string) => {
    ipcRenderer.send("hx:wa:native-replace-and-send", { text });
  }
});
