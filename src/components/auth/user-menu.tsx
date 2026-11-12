"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ChevronsUpDown, CircleUserRound, LogOut, Mail } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { logoutAction } from "@/lib/auth/actions";
import type { AuthUser } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

export function UserMenu({
  user,
  labelClassName,
}: {
  user: AuthUser;
  labelClassName: string;
}) {
  const [state, action, pending] = useActionState(logoutAction, {});
  const avatar = (
    <Avatar aria-hidden="true">
      <AvatarFallback className="font-medium">
        {user.username.slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  aria-label={`用户菜单：${user.username}`}
                  className="h-12 min-w-0 w-full justify-center gap-2 p-1 text-left group-data-[mode=expanded]/navigation:justify-start"
                />
              }
            />
          }
        >
          {avatar}
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-sm font-medium",
              labelClassName,
            )}
          >
            {user.username}
          </span>
          <ChevronsUpDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground",
              labelClassName,
            )}
            aria-hidden="true"
          />
        </TooltipTrigger>
        <TooltipContent side="right">{user.username} · 用户菜单</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        aria-label="用户菜单"
        className="w-56 max-w-[calc(100vw-2rem)]"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center gap-2 py-2 text-popover-foreground">
            {avatar}
            <span
              className="min-w-0 truncate text-sm font-medium"
              title={user.username}
            >
              {user.username}
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link href="/settings/account" />}>
            <CircleUserRound aria-hidden="true" />
            账户设置
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href="/settings/mailboxes" />}>
            <Mail aria-hidden="true" />
            邮箱管理
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <form action={action}>
          <DropdownMenuItem
            nativeButton
            render={<button type="submit" />}
            disabled={pending}
            closeOnClick={false}
            className="w-full justify-start"
          >
            <LogOut aria-hidden="true" />
            {pending ? "正在退出…" : "退出登录"}
          </DropdownMenuItem>
          {state.error && (
            <p role="alert" className="px-2 py-2 text-xs text-destructive">
              {state.error}
            </p>
          )}
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
