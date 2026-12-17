export {}

declare global {
  interface Window {
    dayflowWindows?: {
      invoke: (type: string, payload: Record<string,unknown>) => Promise<Record<string, unknown>>
      onCalendar: (handler: (command: unknown) => { result?: Record<string, unknown>; error?: string }) => () => void
      onNotification: (handler: (detail: unknown) => void) => () => void
      onImport: (handler: (value: string) => void) => () => void
    }
    webkit?: {
      messageHandlers?: {
        dayflow?: {
          postMessage: (message: unknown) => void
        }
      }
    }
    __dayflowNativeResolve?: (id: string, result: Record<string, unknown>) => void
    __dayflowCalendarCommand?: (command: unknown) => { result?: Record<string, unknown>; error?: string }
  }
}
