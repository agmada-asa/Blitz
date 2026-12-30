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
  // The window has no title bar, so the page makes room for its buttons.
  ...(process.argv.includes("--blitz-window-buttons")
    ? {
        /** Moves the window's buttons to a point on the page, or hides them. */
        placeWindowButtons: (at) => ipcRenderer.invoke("desktop:place-window-buttons", at),
        /** Follows whether the window fills the screen, starting with whether it does now. */
        onFullScreen: (listener) => {
          const onChange = (_event, fullScreen) => listener(fullScreen)
          ipcRenderer.on("desktop:full-screen", onChange)
          ipcRenderer.invoke("desktop:full-screen").then(listener, () => undefined)
          return () => ipcRenderer.removeListener("desktop:full-screen", onChange)
        },
      }
    : {}),
  ...(process.argv.includes("--blitz-window-controls")
    ? {
        /** Draws the buttons in the window's corner for a dark or a light page, in the middle of a height. */
        setWindowControls: (dark, height) => ipcRenderer.invoke("desktop:window-controls", dark, height),
      }
    : {}),
  ...(process.argv.includes("--blitz-updatable")
    ? {
        /** Looks for a new version, as the app menu does. */
        checkForUpdates: () => ipcRenderer.invoke("desktop:check-updates"),
      }
    : {}),
})
