/**
 * An endpoint as the feed names it: host plus path, no scheme, no trailing
 * slash on a bare host. Truncation is the row's job (CSS), not the label's.
 */
export function endpointLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}
