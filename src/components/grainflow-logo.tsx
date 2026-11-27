"use client";

import { useId } from "react";

export function GrainflowMark({
  size = 34,
  animated = true,
  className = "",
}: {
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const badgeGradId = `gf-badge-${uid}`;
  const waveGradId = `gf-wave-${uid}`;
  const clipId = `gf-clip-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 160 160"
      fill="none"
      aria-hidden="true"
      className={`gf-mark-svg ${animated ? "" : "gf-static"} ${className}`.trim()}
    >
      <defs>
        <linearGradient id={badgeGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1F5C4D" />
          <stop offset="100%" stopColor="#143F35" />
        </linearGradient>
        <linearGradient id={waveGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E8B84B" />
          <stop offset="100%" stopColor="#F2CE6E" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="8" y="8" width="144" height="144" rx="32" />
        </clipPath>
      </defs>

      <g className={animated ? "gf-badge" : undefined}>
        <rect
          className={animated ? "gf-ring" : undefined}
          x="2"
          y="2"
          width="156"
          height="156"
          rx="36"
          fill="none"
          stroke="#E8B84B"
          strokeWidth="3"
        />
        <rect x="8" y="8" width="144" height="144" rx="32" fill={`url(#${badgeGradId})`} />

        <g clipPath={`url(#${clipId})`}>
          <g className={animated ? "gf-waveband" : undefined}>
            <path
              d="M 24 112 C 55 98,85 126,116 108 C 128 101,136 103,136 103 L 136 128 C 120 140,96 118,64 132 C 46 140,32 136,24 130 Z"
              fill={`url(#${waveGradId})`}
              opacity="0.9"
            />
            <path
              d="M 24 126 C 52 114,84 138,112 122 C 124 115,132 117,136 119 L 136 136 C 118 146,92 128,62 140 C 44 147,32 143,24 138 Z"
              fill="#FBE6B0"
              opacity="0.55"
            />
            <path
              d="M 144 112 C 175 98,205 126,236 108 C 248 101,256 103,256 103 L 256 128 C 240 140,216 118,184 132 C 166 140,152 136,144 130 Z"
              fill={`url(#${waveGradId})`}
              opacity="0.9"
            />
            <path
              d="M 144 126 C 172 114,204 138,232 122 C 244 115,252 117,256 119 L 256 136 C 238 146,212 128,182 140 C 164 147,152 143,144 138 Z"
              fill="#FBE6B0"
              opacity="0.55"
            />
          </g>
        </g>

        <path
          d="M 80 120 C 74 98 86 82 80 60 C 75 42 85 28 80 14"
          stroke="#F7E2A6"
          strokeWidth="4"
          fill="none"
          strokeLinecap="round"
        />

        <ellipse className={animated ? "gf-kernel" : undefined} cx="62" cy="106" rx="15" ry="7.5" transform="rotate(-35 62 106)" fill="#F7E2A6" style={animated ? { animationDelay: "0.22s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="98" cy="106" rx="15" ry="7.5" transform="rotate(35 98 106)" fill="#F7E2A6" style={animated ? { animationDelay: "0.26s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="60" cy="82" rx="13" ry="6.5" transform="rotate(-32 60 82)" fill="#F7E2A6" style={animated ? { animationDelay: "0.34s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="100" cy="82" rx="13" ry="6.5" transform="rotate(32 100 82)" fill="#F7E2A6" style={animated ? { animationDelay: "0.38s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="62" cy="58" rx="11" ry="5.5" transform="rotate(-30 62 58)" fill="#F7E2A6" style={animated ? { animationDelay: "0.46s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="98" cy="58" rx="11" ry="5.5" transform="rotate(30 98 58)" fill="#F7E2A6" style={animated ? { animationDelay: "0.50s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="65" cy="37" rx="9" ry="4.5" transform="rotate(-28 65 37)" fill="#F7E2A6" style={animated ? { animationDelay: "0.58s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="95" cy="37" rx="9" ry="4.5" transform="rotate(28 95 37)" fill="#F7E2A6" style={animated ? { animationDelay: "0.62s" } : undefined} />
        <ellipse className={animated ? "gf-kernel" : undefined} cx="80" cy="16" rx="7" ry="9" fill="#F7E2A6" style={animated ? { animationDelay: "0.70s" } : undefined} />
      </g>
    </svg>
  );
}

const wordChars = [
  { ch: "G", gold: false, delay: "0.30s" },
  { ch: "r", gold: false, delay: "0.34s" },
  { ch: "a", gold: false, delay: "0.38s" },
  { ch: "i", gold: false, delay: "0.42s" },
  { ch: "n", gold: false, delay: "0.46s" },
  { ch: "f", gold: true, delay: "0.50s" },
  { ch: "l", gold: true, delay: "0.54s" },
  { ch: "o", gold: true, delay: "0.58s" },
  { ch: "w", gold: true, delay: "0.62s" },
] as const;

export function GrainflowLogo({
  size = "sidebar",
  showTagline = false,
  className = "",
}: {
  size?: "compact" | "sidebar" | "hero";
  showTagline?: boolean;
  className?: string;
}) {
  const markSize = size === "hero" ? 44 : size === "compact" ? 28 : 34;

  return (
    <span className={`gf-lockup gf-lockup-${size} ${className}`.trim()} translate="no">
      <GrainflowMark size={markSize} />
      <span className="gf-lockup-copy">
        <span className="gf-wordmark">
          {wordChars.map((item, index) => (
            <span
              key={index}
              className={`gf-word ${item.gold ? "gf-word-flow" : ""}`}
              style={{ animationDelay: item.delay }}
            >
              {item.ch}
            </span>
          ))}
        </span>
        {showTagline ? (
          <span className="gf-tag" style={{ animationDelay: "0.9s" }}>
            Order to audit, end to end
          </span>
        ) : null}
      </span>
    </span>
  );
}
