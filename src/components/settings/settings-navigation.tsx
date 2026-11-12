"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, CircleUserRound, Mail } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const items = [
  { href: "/settings/account", label: "账户与安全", icon: CircleUserRound },
  { href: "/settings/mailboxes", label: "邮箱管理", icon: Mail },
];

export function SettingsNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="设置导航" className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <div className="flex gap-1">
        {items.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
            className={cn(
              buttonVariants({ variant: pathname === href ? "secondary" : "ghost" }),
              "min-h-11 justify-start px-3 text-sm",
            )}
          >
            <Icon aria-hidden="true" />
            {label}
          </Link>
        ))}
      </div>
      <Link
        href="/inbox"
        className={cn(buttonVariants({ variant: "ghost" }), "min-h-11 w-fit justify-start text-sm")}
      >
        <ArrowLeft aria-hidden="true" />
        返回邮箱
      </Link>
    </nav>
  );
}
