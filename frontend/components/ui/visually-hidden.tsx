import type { ElementType, ReactNode } from "react";

import { cn } from "@/lib/utils/cn";

/**
 * Hidden from sight, present for assistive technology. `display: none` and
 * `visibility: hidden` would remove it from the accessibility tree too, which is
 * the opposite of what this is for.
 */
export function VisuallyHidden({
  as: Tag = "span",
  className,
  children,
}: {
  as?: ElementType;
  className?: string;
  children: ReactNode;
}) {
  return <Tag className={cn("sr-only", className)}>{children}</Tag>;
}
