import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxOutboundConfirm", {
  dismiss: () => {
    ipcRenderer.send("hx:outbound-confirm:dismiss");
  },
  action: (payload: { type: string; text?: string }) => {
    ipcRenderer.send("hx:outbound-confirm:action", payload);
  }
});
