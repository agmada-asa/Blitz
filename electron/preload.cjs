/** Exposes the minimal, validated native desktop API to the renderer sandbox. */

const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("blitzDesktop", {
  /** Returns managed process state for the desktop status surface. */
  getServiceStatus: () => ipcRenderer.invoke("desktop:service-status"),
  /** Opens one existing file inside the selected project. */
  openFile: (projectId, path) =>
    ipcRenderer.invoke("desktop:open-file", { projectId, path }),
  /** Reveals one existing file inside the selected project in Finder. */
  revealFile: (projectId, path) =>
    ipcRenderer.invoke("desktop:reveal-file", { projectId, path }),
  /** Reveals the log of the last update that failed. */
  showBuildLog: () => ipcRenderer.invoke("desktop:show-build-log"),
  /** Returns whether the system is known to block Blitz's notifications. */
  notificationsBlocked: () => ipcRenderer.invoke("desktop:notifications-blocked"),
  /** Opens the system's notification settings. */
  openNotificationSettings: () => ipcRenderer.invoke("desktop:notification-settings"),
  // Only macOS has a share menu.
  ...(process.platform === "darwin"
    ? {
        /** Opens the share menu for a `.blitz` file that was just made. */
        shareFile: (token) => ipcRenderer.invoke("desktop:share-file", token),
      }
    : {}),
  ...(process.argv.includes("--blitz-updatable")
    ? {
        /** Looks for a new version, as the app menu does. */
        checkForUpdates: () => ipcRenderer.invoke("desktop:check-updates"),
      }
    : {}),
})
