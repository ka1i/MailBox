"use client";

import { Moon, Sun, SunMoon } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const subscribe = () => () => {};
const themeLabels = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};
const themeOptions = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: SunMoon },
] as const;

export function ThemeSelector({
  className,
}: {
  className?: string;
}) {
  const { theme, setTheme } = useTheme();
  // Saved browser preferences are available only after hydration.
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const currentTheme =
    hydrated && (theme === "light" || theme === "dark") ? theme : "system";
  const label = `切换主题，当前：${themeLabels[currentTheme]}`;

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              disabled={!hydrated}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={label}
                  className={className}
                />
              }
            />
          }
        >
          <SunMoon aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        aria-label="主题外观"
        className="w-48 max-w-[calc(100vw-1rem)]"
      >
        <DropdownMenuRadioGroup value={currentTheme} onValueChange={setTheme}>
          {themeOptions.map(({ value, icon: Icon }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              closeOnClick
            >
              <Icon aria-hidden="true" />
              <span className="min-w-0 flex-1">{themeLabels[value]}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
