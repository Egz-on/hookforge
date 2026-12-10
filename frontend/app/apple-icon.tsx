import { iconTile } from "./icon-tile";

/** Home-screen icon: the favicon tile at Apple's 180px touch-icon size. */
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return iconTile(size.width);
}
