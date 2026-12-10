import { ogImage, OG_SIZE } from "@/lib/seo/og";

/** The landing page's OG card — same template, same palette, same fonts. */
export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Hookforge — ship webhooks that actually arrive";

export default async function Image() {
  return ogImage({
    eyebrow: "Webhook infrastructure",
    title: "Ship webhooks that actually arrive.",
    description: "Sign, queue, retry, and deliver every event — then watch each attempt land.",
  });
}
