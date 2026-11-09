import Link from "next/link";
import Image from "next/image";
import type { ReactNode } from "react";
import { ThemeSelector } from "@/components/theme-selector";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SettingsNavigation } from "@/components/settings/settings-navigation";
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delay={200}>
      <div className="min-h-dvh bg-background font-sans">
        <a
          href="#settings-content"
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-3"
        >
          跳过导航，进入设置
        </a>
        <header className="flex h-[51px] items-center gap-3 border-b px-5">
          <Link
            href="/inbox"
            className="flex items-center gap-2 text-sm font-semibold"
          >
            <Image
              src="/favicon.ico"
              alt=""
              width={24}
              height={24}
              unoptimized
            />
            Mailbox
          </Link>
          <span className="text-sm text-muted-foreground">/ 设置</span>
          <div className="ml-auto">
            <ThemeSelector />
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-[928px] flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
          <SettingsNavigation />
          <main
            id="settings-content"
            tabIndex={-1}
            className="@container/settings min-w-0 w-full outline-none [&_[data-slot=button]]:min-h-11 [&_[data-slot=button]]:text-sm sm:[&_[data-slot=button]]:min-h-10 pointer-coarse:[&_[data-slot=button]]:min-h-11 [&_input:not([type=checkbox]):not([type=hidden])]:h-11 sm:[&_input:not([type=checkbox]):not([type=hidden])]:h-10 pointer-coarse:[&_input:not([type=checkbox]):not([type=hidden])]:h-11 [&_input:not([type=checkbox]):not([type=hidden])]:text-base sm:pointer-fine:[&_input:not([type=checkbox]):not([type=hidden])]:text-sm [&_select]:text-base sm:pointer-fine:[&_select]:text-sm"
          >
            {children}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
