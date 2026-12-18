import { cn } from "@/lib/cn";

/** The small vermilion seal that holds the brand's one Chinese character. */
export function SealMark({
  size = 36,
  className,
  tone = "accent",
}: {
  size?: number;
  className?: string;
  tone?: "accent" | "ink" | "paper";
}) {
  return (
    <span
      className={cn("seal-mark", `seal-mark--${tone}`, className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.6) }}
      aria-hidden="true"
    >
      卡
    </span>
  );
}

export function Wordmark({
  className,
  size = 34,
  showText = true,
}: {
  className?: string;
  size?: number;
  showText?: boolean;
}) {
  return (
    <span className={cn("wordmark", className)} aria-label="Kǎ">
      <SealMark size={size} />
      {showText ? <span className="wordmark__text">kǎ</span> : null}
    </span>
  );
}
