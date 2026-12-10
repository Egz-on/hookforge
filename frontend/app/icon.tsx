import { iconTile } from "./icon-tile";

/** The favicon: the hook mark on paper, generated instead of vendored. */
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return iconTile(size.width);
}
