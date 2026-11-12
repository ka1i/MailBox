"use client";

import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from "react";

export function SensitiveForm(props: ComponentPropsWithoutRef<"form">) {
  const ref = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    const form = ref.current;
    if (!form) return;
    // Next Activity and the browser back/forward cache can both preserve form drafts.
    const clearDraft = () => form.reset();
    window.addEventListener("pagehide", clearDraft);
    return () => {
      window.removeEventListener("pagehide", clearDraft);
      clearDraft();
    };
  }, []);

  return <form ref={ref} {...props} />;
}
