"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

type NavigationState = {
  isExpanded: boolean;
  toggleNavigation: () => void;
};

const NavigationContext = createContext<NavigationState | null>(null);

export function MailboxNavigationProvider({ children }: { children: ReactNode }) {
  const [isExpanded, setIsExpanded] = useState(true);

  return (
    <NavigationContext.Provider
      value={{
        isExpanded,
        toggleNavigation: () => setIsExpanded((expanded) => !expanded),
      }}
    >
      {children}
    </NavigationContext.Provider>
  );
}

export function useMailboxNavigation() {
  const context = useContext(NavigationContext);
  if (!context) {
    throw new Error("useMailboxNavigation must be used within MailboxNavigationProvider");
  }
  return context;
}
