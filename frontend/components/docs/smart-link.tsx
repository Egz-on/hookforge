import Link from "next/link";
import type { AnchorHTMLAttributes } from "react";

/**
 * The `a` in the MDX map. Internal paths get client-side navigation, in-page
 * anchors stay native (the autolinked heading `#`s), and external URLs open in
 * a new tab with the rel hardening the security notes require.
 */
export function SmartLink({
  href = "",
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement>) {
  if (href.startsWith("/")) {
    return (
      <Link href={href} {...rest}>
        {children}
      </Link>
    );
  }

  if (href.startsWith("#")) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }

  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  );
}
