import { createAppStore } from "../create-store"

interface LayoutState {
  isSidebarCollapsed: boolean
  actions: {
    toggleSidebar: () => void
    setSidebarCollapsed: (collapsed: boolean) => void
  }
}

export const useLayoutStore = createAppStore<LayoutState>("LayoutStore", (set) => ({
  isSidebarCollapsed: false,
  actions: {
    toggleSidebar: () =>
      set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed }), false, "layout/toggleSidebar"),
    setSidebarCollapsed: (isSidebarCollapsed) =>
      set({ isSidebarCollapsed }, false, "layout/setSidebarCollapsed"),
  },
}))
