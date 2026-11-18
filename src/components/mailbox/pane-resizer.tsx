"use client";
import { useEffect, useRef, useState } from "react";
import { useMailboxNavigation } from "./navigation-provider";

export function PaneResizer({ panel }: { panel: "list" | "navigation" }) {
  const { listWidth, navigationWidth, resize } = useMailboxNavigation();
  const divider = useRef<HTMLDivElement>(null);
  const start = useRef({ x: 0, width: 0 });
  const [availableWidth, setAvailableWidth] = useState(480);
  useEffect(() => {
    const container = divider.current?.parentElement;
    if (panel !== "list" || !container) return;
    const observer = new ResizeObserver(([entry]) => {
      // Keep 360px for the reader and 4px for its separator, matching the CSS clamp.
      setAvailableWidth(
        Math.max(280, Math.floor(entry.contentRect.width - 364)),
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [panel]);
  const min = panel === "list" ? 280 : 192;
  const max = panel === "list" ? Math.min(480, availableWidth) : 280;
  const width = panel === "list" ? Math.min(listWidth, max) : navigationWidth;
  function change(value: number) {
    resize(panel, Math.max(min, Math.min(max, Math.round(value))));
  }
  return (
    <div
      ref={divider}
      role="separator"
      aria-label={panel === "list" ? "调整邮件列表宽度" : "调整导航宽度"}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-controls={panel === "list" ? "mail-list" : "desktop-navigation"}
      tabIndex={0}
      className="z-20 -ml-0.5 w-1 shrink-0 touch-none cursor-col-resize outline-none hover:bg-primary/40 focus-visible:bg-primary active:bg-primary"
      onPointerDown={(e) => {
        start.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
        e.currentTarget.focus();
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          change(start.current.width + e.clientX - start.current.x);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onDoubleClick={() => change(panel === "list" ? 360 : 224)}
      onKeyDown={(e) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        change(
          e.key === "Home"
            ? min
            : e.key === "End"
              ? max
              : width +
                (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 40 : 10),
        );
      }}
    />
  );
}
