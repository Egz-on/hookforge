import { Fraunces, Geist, JetBrains_Mono } from "next/font/google";

/**
 * All three faces are self-hosted through `next/font`: zero external font
 * requests at runtime, no layout shift, and a CSP that never has to allow a
 * font CDN.
 *
 * Fraunces is the Warm Editorial display face — a variable serif, so one file
 * covers every heading weight, and the `opsz` axis lets large marketing
 * headlines tighten while small console headings stay sturdy on their own.
 */
export const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
  axes: ["opsz"],
});

export const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});

export const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const fontVariables = [fraunces.variable, geist.variable, jetbrainsMono.variable].join(" ");
