/** Types the isolated Electron bridge used by project file actions and Settings › Updates. */

export {}

declare global {
  interface Window {
    /** Present only inside the sandboxed local Electron renderer. */
    blitzDesktop?: {
      getServiceStatus: () => Promise<Record<string, string>>
      openFile: (projectId: string, path: string) => Promise<string>
      revealFile: (projectId: string, path: string) => Promise<string>
      /** Missing until an app opened before this was added is reopened. */
      showBuildLog?: () => Promise<void>
    }
  }
}
