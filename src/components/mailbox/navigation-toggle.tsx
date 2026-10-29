"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useMailboxNavigation } from "@/components/mailbox/navigation-provider";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function NavigationToggle() {
  const { isExpanded, toggleNavigation } = useMailboxNavigation();
  const label = isExpanded ? "收起导航" : "展开导航";
  const Icon = isExpanded ? PanelLeftClose : PanelLeftOpen;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-expanded={isExpanded}
            aria-controls="desktop-navigation"
            onClick={toggleNavigation}
            className="shrink-0"
          />
        }
      >
        <Icon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
