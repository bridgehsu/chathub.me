import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxThemePopup", {
  pick: (theme: "light" | "dark") => {
    ipcRenderer.send("hx:ui:theme-popup-pick", { theme });
  },
  dismiss: () => {
    ipcRenderer.send("hx:ui:theme-popup-dismiss");
  }
});
