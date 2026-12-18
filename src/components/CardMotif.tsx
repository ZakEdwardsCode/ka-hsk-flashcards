import type { CSSProperties } from "react";
import type { Motif } from "@/lib/theme";

type Props = {
  motif: Motif;
  className?: string;
  style?: CSSProperties;
  /** Stroke color. Defaults to currentColor. */
  color?: string;
  /** Fill color for enclosed shapes. Defaults to a soft paper highlight. */
  fill?: string;
};

/**
 * Soft, geometric friends that live on each card. Purely decorative.
 * Drawn on a 200 × 200 canvas so they stay crisp at any size.
 */
export function CardMotif({ motif, className, style, color = "currentColor", fill = "rgba(255,255,255,0.42)" }: Props) {
  const common = {
    fill: "none",
    stroke: color,
    strokeWidth: 7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  return (
    <svg
      viewBox="0 0 200 200"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {motif === "sun" && (
        <g {...common}>
          <circle cx="100" cy="100" r="34" fill={fill} />
          <path d="M100 26v18M100 156v18M26 100h18M156 100h18M48 48l13 13M139 139l13 13M152 48l-13 13M61 139l-13 13" />
          <circle cx="88" cy="96" r="3.5" fill={color} stroke="none" />
          <circle cx="112" cy="96" r="3.5" fill={color} stroke="none" />
          <path d="M88 112c7 7 17 7 24 0" strokeWidth="5" />
        </g>
      )}

      {motif === "sprout" && (
        <g {...common}>
          <path d="M100 164V76" />
          <path d="M100 110c-34 0-50-22-50-48 28-2 50 14 50 48Z" fill={fill} />
          <path d="M100 92c4-30 24-44 50-44 2 28-14 48-50 44Z" fill={fill} />
          <path d="M56 164h88" strokeWidth="6" />
          <path d="M126 58c6 8 7 18 4 28" strokeWidth="4" opacity=".45" />
        </g>
      )}

      {motif === "wave" && (
        <g {...common}>
          <path d="M24 78c18-18 36-18 54 0s36 18 54 0 36-18 44-6" />
          <path d="M24 110c18-18 36-18 54 0s36 18 54 0 36-18 44-6" fill={fill} />
          <path d="M24 142c18-18 36-18 54 0s36 18 54 0 36-18 44-6" opacity=".55" />
          <circle cx="150" cy="46" r="14" fill={fill} />
        </g>
      )}

      {motif === "cloud" && (
        <g {...common}>
          <path
            d="M54 132c-16 0-28-12-28-27 0-14 10-25 24-27 5-20 23-34 44-34 24 0 43 16 47 38 16 2 28 14 28 29 0 12-10 21-23 21H54Z"
            fill={fill}
          />
          <path d="M78 154h8M104 154h8M130 154h8" opacity=".5" />
          <circle cx="142" cy="50" r="15" fill={fill} />
        </g>
      )}

      {motif === "moon" && (
        <g {...common}>
          <path d="M128 40c-34 8-52 44-38 76 11 26 38 40 64 34-14 18-36 28-61 24-38-6-64-42-58-80 6-38 42-64 80-58 5 1 9 2 13 4Z" fill={fill} />
          <path d="m146 58 5 13 13 5-13 5-5 13-5-13-13-5 13-5 5-13Z" fill={color} stroke="none" />
          <circle cx="156" cy="118" r="5" fill={color} stroke="none" />
        </g>
      )}

      {motif === "arch" && (
        <g {...common}>
          <path d="M42 160V100c0-32 26-58 58-58s58 26 58 58v60" fill={fill} />
          <path d="M68 160v-58c0-18 14-32 32-32s32 14 32 32v58" />
          <path d="M92 160v-54c0-5 4-9 8-9s8 4 8 9v54" opacity=".65" />
          <path d="M26 160h148" />
        </g>
      )}

      {motif === "spark" && (
        <g {...common}>
          <path d="M100 34c5 36 22 53 58 58-36 5-53 22-58 58-5-36-22-53-58-58 36-5 53-22 58-58Z" fill={fill} />
          <path d="M154 42c2 12 7 17 19 19-12 2-17 7-19 19-2-12-7-17-19-19 12-2 17-7 19-19Z" fill={color} stroke="none" />
          <circle cx="46" cy="144" r="7" fill={color} stroke="none" />
        </g>
      )}

      {motif === "bloom" && (
        <g {...common}>
          <g transform="translate(100 100)">
            {[0, 60, 120, 180, 240, 300].map((deg) => (
              <ellipse key={deg} cx="0" cy="-45" rx="22" ry="36" transform={`rotate(${deg})`} fill={fill} />
            ))}
            <circle r="18" fill={color} stroke="none" />
            <circle r="7" fill={fill} stroke="none" />
          </g>
        </g>
      )}
    </svg>
  );
}
