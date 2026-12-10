import { BrandMark } from "@/components/ui/brand-mark";

export interface WordmarkProps {
  size?: "sm" | "md";
}

/** Logo lockup: the oxblood hook mark beside the "Hookforge" name. */
export function Wordmark({ size = "md" }: WordmarkProps) {
  const md = size === "md";

  return (
    <>
      <BrandMark className={`shrink-0 ${md ? "size-8" : "size-7"}`} />
      <span
        className={`font-display font-semibold tracking-[-0.01em] ${
          md ? "text-[19px]" : "text-base"
        }`}
      >
        Hookforge
      </span>
    </>
  );
}
