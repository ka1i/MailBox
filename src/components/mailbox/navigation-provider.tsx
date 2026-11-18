"use client";

import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
const defaults = { isExpanded: true, listWidth: 360, navigationWidth: 224 };
type Layout = typeof defaults;
type NavigationState = Layout & {
  toggleNavigation: () => void;
  resize: (panel: "list" | "navigation", width: number) => void;
};
const NavigationContext = createContext<NavigationState | null>(null);
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("mailbox-layout", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("mailbox-layout", callback);
  };
}
export function MailboxNavigationProvider({
  userId,
  children,
}: {
  userId: string;
  children: ReactNode;
}) {
  const key = `mailbox-layout:${userId}`;
  const [temporaryLayout, setTemporaryLayout] = useState<Layout | null>(null);
  const snapshot = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) || "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  let layout = defaults;
  try {
    const stored = JSON.parse(snapshot);
    layout = {
      isExpanded:
        typeof stored.isExpanded === "boolean" ? stored.isExpanded : true,
      listWidth: Math.max(280, Math.min(480, Number(stored.listWidth) || 360)),
      navigationWidth: Math.max(
        192,
        Math.min(280, Number(stored.navigationWidth) || 224),
      ),
    };
  } catch {
    /* Missing or invalid browser preferences use the default layout. */
  }
  layout = temporaryLayout ?? layout;
  function save(next: Layout) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setTemporaryLayout(null);
    } catch {
      setTemporaryLayout(next);
    }
    window.dispatchEvent(new Event("mailbox-layout"));
  }
  return (
    <NavigationContext.Provider
      value={{
        ...layout,
        toggleNavigation: () =>
          save({ ...layout, isExpanded: !layout.isExpanded }),
        resize: (panel, width) =>
          save({
            ...layout,
            [panel === "list" ? "listWidth" : "navigationWidth"]: width,
          }),
      }}
    >
      {children}
    </NavigationContext.Provider>
  );
}
export function useMailboxNavigation() {
  const context = useContext(NavigationContext);
  if (!context) throw new Error("Mailbox navigation context is missing");
  return context;
}
