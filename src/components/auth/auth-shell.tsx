import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeSelector } from "@/components/theme-selector";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./auth-shell.css";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delay={200}>
      <div className="relative isolate flex min-h-dvh flex-col bg-background">
        <div aria-hidden="true" className="auth-background" />
        <header className="relative flex min-h-20 shrink-0 items-center justify-between gap-4 px-8 py-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2.5 rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-4 focus-visible:ring-offset-background"
          >
            <Image src="/favicon.ico" width={26} height={26} alt="" unoptimized loading="eager" />
            <span>Mailbox</span>
          </Link>
          <ThemeSelector />
        </header>
        <main
          id="main-content"
          className="relative flex flex-1 flex-col items-center justify-center px-6 pt-16 pb-28"
        >
          <div className="flex w-full max-w-[22rem] flex-col gap-6">
            <p className="text-center font-medium">Mailbox</p>
            {children}
          </div>
        </main>
      </div>
    </TooltipProvider>
  );
}
