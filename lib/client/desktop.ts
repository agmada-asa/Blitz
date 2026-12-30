/** Types the isolated Electron bridge used by project file actions, Notifications and Settings › Updates. */

export {}

declare global {
  interface Window {
    /** Present only inside the sandboxed local Electron renderer. */
    blitzDesktop?: {
      getServiceStatus: () => Promise<Record<string, string>>
      openFile: (projectId: string, path: string) => Promise<string>
      revealFile: (projectId: string, path: string) => Promise<string>
      /** Opens the Mac's share menu for a `.blitz` file that was just made. Absent on other systems and in older apps. */
      shareFile?: (token: string) => Promise<void>
      /** Looks for a new version, as the app menu does. Absent in older apps. */
      checkForUpdates?: () => Promise<void>
      /** Missing until an app opened before this was added is reopened. */
      showBuildLog?: () => Promise<void>
      /**
       * Moves the window's close, minimise and zoom buttons, which are drawn over the page, or hides
       * them with `null`. Present only on a Mac, in an app whose window has no title bar.
       * @param at Where the top left of the first button goes, in the page's pixels.
       */
      placeWindowButtons?: (at: { x: number; y: number } | null) => Promise<void>
      /**
       * Follows whether the window fills the screen, where macOS keeps its buttons out of the page.
       * Tells the listener at once, then on every change. Present with `placeWindowButtons`.
       * @returns A function that stops following it.
       */
      onFullScreen?: (listener: (fullScreen: boolean) => void) => () => void
      /** Whether the system is known to block Blitz's notifications. Absent in older apps, like the next one. */
      notificationsBlocked?: () => Promise<boolean>
      /** Opens the system's notification settings. */
      openNotificationSettings?: () => Promise<void>
    }
  }
}
