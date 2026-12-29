import type { CSSProperties, ReactNode, SVGProps } from "react";

/**
 * Clarity Loop real-life icon set.
 *
 * Every icon is drawn as the real object it stands for: a book has a cover,
 * spine, page block and bookmark ribbon; a padlock has a shackle and keyhole;
 * a rocket has a nose cone, window, fins and flame. Each object carries at
 * least three tones (base, highlight, shadow) with a consistent light source
 * from the top left. Gradients live inside the icon artwork only; the app
 * chrome around them stays flat.
 *
 * These components are drop-in replacements for the lucide-react icons the
 * app used before (same names, same `size` / `className` props).
 */

export type IconProps = {
  size?: number | string;
  className?: string;
  style?: CSSProperties;
} & Omit<SVGProps<SVGSVGElement>, "width" | "height">;

function Svg({ size = 24, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

function icon(body: ReactNode) {
  return function IconComponent(props: IconProps) {
    return <Svg {...props}>{body}</Svg>;
  };
}

/* ------------------------------------------------------------------ */
/* Books                                                               */
/* ------------------------------------------------------------------ */

function closedBook(extra?: ReactNode, ribbon = true) {
  return (
    <>
      <defs>
        <linearGradient id="ic-book-cover" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2c4a73" />
          <stop offset="0.55" stopColor="#16283f" />
          <stop offset="1" stopColor="#0a1424" />
        </linearGradient>
        <linearGradient id="ic-book-pages" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fdf6e3" />
          <stop offset="1" stopColor="#e3d0a4" />
        </linearGradient>
        <linearGradient id="ic-ribbon" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e2604f" />
          <stop offset="1" stopColor="#a02c2c" />
        </linearGradient>
      </defs>
      <rect x="4.4" y="2.4" width="15.2" height="19.2" rx="2.2" fill="url(#ic-book-cover)" />
      <rect x="6.6" y="2.4" width="1.7" height="19.2" fill="#000000" opacity="0.28" />
      <rect x="8.6" y="2.4" width="0.8" height="19.2" fill="#ffffff" opacity="0.14" />
      <rect x="17" y="4" width="2.6" height="16" rx="1.1" fill="url(#ic-book-pages)" />
      <path d="M17.2 7h2.2M17.2 10h2.2M17.2 13h2.2M17.2 16h2.2" stroke="#c9ab72" strokeWidth="0.7" />
      <rect x="10.6" y="6" width="5.4" height="1.15" rx="0.55" fill="#e9c877" />
      <rect x="11.4" y="8.3" width="3.8" height="1" rx="0.5" fill="#c9992e" />
      {ribbon ? (
        <path d="M14.6 2.4v6.4l-1.7-1.5-1.7 1.5V2.4z" fill="url(#ic-ribbon)" transform="translate(1.4 0)" />
      ) : null}
      <ellipse cx="8.6" cy="5.4" rx="2.6" ry="1.6" fill="#ffffff" opacity="0.13" />
      {extra}
    </>
  );
}

export const BookOpenText = icon(closedBook());

export const BookMarked = icon(closedBook());

export const BookCheck = icon(
  closedBook(
    <g>
      <circle cx="17.6" cy="17.8" r="3.4" fill="#2f7a4d" stroke="#fdf6e3" strokeWidth="1" />
      <path d="M16.1 17.8l1.1 1.1 2-2.2" stroke="#ffffff" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>,
    false,
  ),
);

export const BookCopy = icon(
  <>
    <g transform="translate(4.4 -1.4) scale(0.86)" opacity="0.75">
      {closedBook(undefined, false)}
    </g>
    <g transform="translate(-1.6 2.2) scale(0.9)">
      {closedBook()}
    </g>
  </>,
);

export const BookOpen = icon(
  <>
    <defs>
      <linearGradient id="ic-open-pages" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fdf6e3" />
        <stop offset="1" stopColor="#e8d5ab" />
      </linearGradient>
      <linearGradient id="ic-open-cover" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2c4a73" />
        <stop offset="1" stopColor="#0a1424" />
      </linearGradient>
    </defs>
    <path
      d="M12 6.1c-2.6-1.5-5.7-1.7-8.6-.9v13.5c2.9-.8 6-.6 8.6.9 2.6-1.5 5.7-1.7 8.6-.9V5.2c-2.9-.8-6-.6-8.6.9z"
      transform="translate(0 1.1)"
      fill="url(#ic-open-cover)"
    />
    <path
      d="M12 5.4C9.4 3.9 6.3 3.7 3.4 4.5v13.4c2.9-.8 6-.6 8.6.9 2.6-1.5 5.7-1.7 8.6-.9V4.5c-2.9-.8-6-.6-8.6.9z"
      fill="url(#ic-open-pages)"
    />
    <path d="M12 5.4v13.4" stroke="#c9ab72" strokeWidth="0.9" />
    <path d="M5.4 7.6c1.5-.3 3-.2 4.4.3M5.4 10.4c1.5-.3 3-.2 4.4.3M5.4 13.2c1.5-.3 3-.2 4.4.3M14.2 7.9c1.4-.5 2.9-.6 4.4-.3M14.2 10.7c1.4-.5 2.9-.6 4.4-.3M14.2 13.5c1.4-.5 2.9-.6 4.4-.3" stroke="#b39b5e" strokeWidth="0.75" strokeLinecap="round" />
    <ellipse cx="7.4" cy="5.6" rx="2.4" ry="1" fill="#ffffff" opacity="0.35" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Writing tools                                                       */
/* ------------------------------------------------------------------ */

export const PenLine = icon(
  <>
    <defs>
      <linearGradient id="ic-pen-body" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#2c4a73" />
        <stop offset="1" stopColor="#0a1424" />
      </linearGradient>
      <linearGradient id="ic-pen-nib" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0d48a" />
        <stop offset="1" stopColor="#b57f1c" />
      </linearGradient>
    </defs>
    <g transform="translate(-2 -2) scale(1.17)">
      <g transform="rotate(-45 12 12)">
        <rect x="9.9" y="1.8" width="4.2" height="11.4" rx="2" fill="url(#ic-pen-body)" />
        <rect x="9.9" y="11.2" width="4.2" height="1.5" fill="#c9992e" />
        <path d="M9.9 13.4h4.2l-0.7 4.1L12 21l-1.4-3.5z" fill="url(#ic-pen-nib)" />
        <path d="M12 15.2v3.4" stroke="#7a5510" strokeWidth="0.8" strokeLinecap="round" />
        <circle cx="12" cy="14.9" r="0.65" fill="#7a5510" />
        <rect x="10.6" y="3" width="1.1" height="8.4" rx="0.55" fill="#ffffff" opacity="0.28" />
      </g>
    </g>
    <circle cx="3.6" cy="20.4" r="1.1" fill="#16283f" />
  </>,
);

export const Pencil = icon(
  <>
    <defs>
      <linearGradient id="ic-pencil-body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#f2c14e" />
        <stop offset="0.5" stopColor="#e9a820" />
        <stop offset="1" stopColor="#c47f10" />
      </linearGradient>
    </defs>
    <g transform="rotate(45 12 12)">
      <rect x="10" y="0.6" width="4" height="1.9" rx="0.8" fill="#e58aa0" />
      <rect x="10" y="2.4" width="4" height="1.9" fill="#aebccb" />
      <rect x="10" y="2.9" width="4" height="0.55" fill="#5b6b7d" />
      <rect x="10" y="4.3" width="4" height="10.4" fill="url(#ic-pencil-body)" />
      <rect x="12" y="4.3" width="2" height="10.4" fill="#000000" opacity="0.12" />
      <path d="M10 14.7h4L12 21z" fill="#f3ddba" />
      <path d="M11.1 18.2h1.8L12 21z" fill="#2b3440" />
    </g>
  </>,
);

export const PenTool = icon(
  <>
    <defs>
      <linearGradient id="ic-nib" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0d48a" />
        <stop offset="0.6" stopColor="#d9a83e" />
        <stop offset="1" stopColor="#9c6d15" />
      </linearGradient>
    </defs>
    <path d="M12 2.4l4.9 9.2c.9 1.7.6 3.8-.8 5.2-1 .9-2.4 1.5-4.1 1.5s-3.1-.6-4.1-1.5c-1.4-1.4-1.7-3.5-.8-5.2z" fill="url(#ic-nib)" />
    <circle cx="12" cy="12.4" r="1.5" fill="#5f430c" />
    <path d="M12 13.9v4" stroke="#5f430c" strokeWidth="1" strokeLinecap="round" />
    <path d="M8.6 19.6h6.8" stroke="#16283f" strokeWidth="1.7" strokeLinecap="round" />
    <ellipse cx="10.2" cy="7.4" rx="1.3" ry="2.4" fill="#ffffff" opacity="0.3" transform="rotate(-18 10.2 7.4)" />
  </>,
);

export const Feather = icon(
  <>
    <defs>
      <linearGradient id="ic-feather" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="#d9c08f" />
        <stop offset="0.55" stopColor="#f6ecd2" />
        <stop offset="1" stopColor="#fdf8ec" />
      </linearGradient>
    </defs>
    <path d="M20.2 3.6C11.8 4.4 5.9 10.4 4.7 19.2l1.7 1.1c8.6-.8 13.2-7.4 13.8-16.7z" fill="url(#ic-feather)" />
    <path d="M5.6 19.6C9.8 13.4 14.4 8.8 19.2 4.8" stroke="#a3803f" strokeWidth="1" strokeLinecap="round" fill="none" />
    <path d="M9.4 14.6l3.2.3M11.8 11.4l3.4.2M14.4 8.2l3.2 0M7.4 17.4l2.8.2" stroke="#c9ab72" strokeWidth="0.8" strokeLinecap="round" />
    <path d="M4.7 19.2L3.4 21.4" stroke="#8a5a33" strokeWidth="1.4" strokeLinecap="round" />
  </>,
);

/* ------------------------------------------------------------------ */
/* AI: a real wand with a star                                         */
/* ------------------------------------------------------------------ */

function wand(extra?: ReactNode) {
  return (
    <>
      <defs>
        <linearGradient id="ic-wand-wood" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#5f3c1f" />
          <stop offset="1" stopColor="#a06a35" />
        </linearGradient>
        <linearGradient id="ic-wand-star" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6dd8f" />
          <stop offset="1" stopColor="#c9992e" />
        </linearGradient>
      </defs>
      <rect x="3.2" y="14.6" width="11.4" height="2.7" rx="1.35" transform="rotate(-45 8.9 15.9)" fill="url(#ic-wand-wood)" />
      <path d="M16.9 1.9l1.3 3.4 3.4 1.3-3.4 1.3-1.3 3.4-1.3-3.4-3.4-1.3 3.4-1.3z" fill="url(#ic-wand-star)" stroke="#9c6d15" strokeWidth="0.5" />
      {extra}
    </>
  );
}

export const Sparkles = icon(
  wand(
    <>
      <path d="M20.6 12.4l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="#e9c877" />
      <path d="M9.6 3.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" fill="#e9c877" />
    </>,
  ),
);

export const WandSparkles = icon(
  wand(
    <>
      <path d="M21 11.6l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" fill="#f0d48a" />
      <path d="M8.8 2.6l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" fill="#f0d48a" />
      <circle cx="20.4" cy="19.4" r="1" fill="#e9c877" />
    </>,
  ),
);

/* ------------------------------------------------------------------ */
/* Rocket (publishing / launch)                                        */
/* ------------------------------------------------------------------ */

export const Rocket = icon(
  <>
    <defs>
      <linearGradient id="ic-rocket-body" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#fdf6e3" />
        <stop offset="0.55" stopColor="#e8e2d2" />
        <stop offset="1" stopColor="#b9b09a" />
      </linearGradient>
      <linearGradient id="ic-rocket-red" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#e2604f" />
        <stop offset="1" stopColor="#a02c2c" />
      </linearGradient>
      <linearGradient id="ic-rocket-flame" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f6dd8f" />
        <stop offset="0.55" stopColor="#ef9b2d" />
        <stop offset="1" stopColor="#d95f26" />
      </linearGradient>
    </defs>
    <path d="M9.6 15.6c-1.9.4-3.6 1.9-4.6 4.1l3.9-1.1" fill="url(#ic-rocket-red)" transform="translate(0 -1.4)" />
    <path d="M14.4 15.6c1.9.4 3.6 1.9 4.6 4.1l-3.9-1.1" fill="url(#ic-rocket-red)" transform="translate(0 -1.4)" />
    <path d="M12 2.2c2.9 2.4 4.4 5.8 4.4 9.8 0 1.5-.2 2.9-.6 4.1H8.2c-.4-1.2-.6-2.6-.6-4.1 0-4 1.5-7.4 4.4-9.8z" fill="url(#ic-rocket-body)" />
    <path d="M12 2.2c1.5 1.3 2.6 2.9 3.3 4.7H8.7c.7-1.8 1.8-3.4 3.3-4.7z" fill="url(#ic-rocket-red)" />
    <circle cx="12" cy="10.6" r="2.3" fill="#16283f" />
    <circle cx="12" cy="10.6" r="1.6" fill="#7fb2d9" />
    <circle cx="11.4" cy="9.9" r="0.55" fill="#ffffff" opacity="0.85" />
    <rect x="8.2" y="14.6" width="7.6" height="1.5" fill="#c9992e" />
    <path d="M10.1 17.3c.1 1.9.8 3.4 1.9 4.5 1.1-1.1 1.8-2.6 1.9-4.5-.6.5-1.2.7-1.9.7s-1.3-.2-1.9-.7z" fill="url(#ic-rocket-flame)" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Charts and data                                                     */
/* ------------------------------------------------------------------ */

function chartBoard(extra: ReactNode) {
  return (
    <>
      <defs>
        <linearGradient id="ic-board" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fdf6e3" />
          <stop offset="1" stopColor="#ead9ae" />
        </linearGradient>
      </defs>
      <rect x="2.6" y="3" width="18.8" height="15.6" rx="1.6" fill="#8a5a33" />
      <rect x="3.8" y="4.2" width="16.4" height="13.2" rx="0.8" fill="url(#ic-board)" />
      {extra}
      <path d="M6 20.6h12" stroke="#5f3c1f" strokeWidth="1.7" strokeLinecap="round" />
    </>
  );
}

export const BarChart3 = icon(
  chartBoard(
    <>
      <defs>
        <linearGradient id="ic-bar-b" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6f9fd8" />
          <stop offset="1" stopColor="#33629e" />
        </linearGradient>
        <linearGradient id="ic-bar-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fd0a5" />
          <stop offset="1" stopColor="#2f7a4d" />
        </linearGradient>
        <linearGradient id="ic-bar-y" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0d48a" />
          <stop offset="1" stopColor="#c9992e" />
        </linearGradient>
      </defs>
      <path d="M5.6 15.6h12.8" stroke="#8a6d3b" strokeWidth="0.9" />
      <rect x="6.6" y="11" width="2.9" height="4.6" fill="url(#ic-bar-b)" />
      <rect x="10.6" y="8.2" width="2.9" height="7.4" fill="url(#ic-bar-g)" />
      <rect x="14.6" y="5.8" width="2.9" height="9.8" fill="url(#ic-bar-y)" />
    </>,
  ),
);

export const ChartLine = icon(
  chartBoard(
    <>
      <path d="M5.8 13.4l3.8-3 3.2 1.8 5-4.8v7.4c0 .5-.4.8-.9.8H6.7c-.5 0-.9-.4-.9-.9z" fill="#4a7fc1" opacity="0.28" />
      <path d="M5.8 13.4l3.8-3 3.2 1.8 5-4.8" stroke="#33629e" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="9.6" cy="10.4" r="1.05" fill="#2f7a4d" stroke="#fdf6e3" strokeWidth="0.6" />
      <circle cx="12.8" cy="12.2" r="1.05" fill="#c9992e" stroke="#fdf6e3" strokeWidth="0.6" />
      <circle cx="17.8" cy="7.4" r="1.05" fill="#a02c2c" stroke="#fdf6e3" strokeWidth="0.6" />
    </>,
  ),
);

export const TrendingUp = icon(
  chartBoard(
    <>
      <path d="M5.8 14.6l4.2-4 3 2.2 4.4-4.6" stroke="#2f7a4d" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M14.2 7.9h3.6v3.6" stroke="#2f7a4d" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>,
  ),
);

export const DatabaseZap = icon(
  <>
    <defs>
      <linearGradient id="ic-db" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#6f9fd8" />
        <stop offset="0.55" stopColor="#4a7fc1" />
        <stop offset="1" stopColor="#2c4f80" />
      </linearGradient>
      <linearGradient id="ic-zap" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f6dd8f" />
        <stop offset="1" stopColor="#d98a1c" />
      </linearGradient>
    </defs>
    <path d="M4 5.4c0-1.7 3.6-3 8-3s8 1.3 8 3v13.2c0 1.7-3.6 3-8 3s-8-1.3-8-3z" fill="url(#ic-db)" />
    <ellipse cx="12" cy="5.4" rx="8" ry="3" fill="#9dc0e8" />
    <path d="M4 12c2.2 1.9 13.8 1.9 16 0M4 18.2c2.2 1.9 13.8 1.9 16 0" stroke="#2c4f80" strokeWidth="0.9" fill="none" opacity="0.65" />
    <path d="M12.8 8.6l-3 4.6h2.2l-1 3.6 3.4-4.9h-2.3l1.2-3.3z" fill="url(#ic-zap)" stroke="#8a5f14" strokeWidth="0.4" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Documents and files                                                 */
/* ------------------------------------------------------------------ */

function docSheet(extra?: ReactNode, lines = true) {
  return (
    <>
      <defs>
        <linearGradient id="ic-doc" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf6" />
          <stop offset="1" stopColor="#eee0bd" />
        </linearGradient>
      </defs>
      <path d="M6 2.6h7.2L18 7.4v13.2a1.4 1.4 0 0 1-1.4 1.4H6a1.4 1.4 0 0 1-1.4-1.4V4A1.4 1.4 0 0 1 6 2.6z" fill="url(#ic-doc)" stroke="#c9ab72" strokeWidth="0.7" />
      <path d="M13.2 2.6v4.8H18z" fill="#d9c08f" />
      {lines ? (
        <path d="M7.2 11h6.4M7.2 13.8h7.6M7.2 16.6h7.6M7.2 19.4h4.6" stroke="#a68d54" strokeWidth="1" strokeLinecap="round" />
      ) : null}
      {extra}
    </>
  );
}

export const FileText = icon(docSheet());

export const File = icon(docSheet(undefined, false));

export const FileStack = icon(
  <>
    <g transform="translate(3.4 -2) scale(0.88)" opacity="0.65">
      {docSheet(undefined, false)}
    </g>
    <g transform="translate(-1.8 1.8) scale(0.92)">
      {docSheet()}
    </g>
  </>,
);

export const Copy = icon(
  <>
    <g transform="translate(3.6 -1.8) scale(0.88)" opacity="0.7">
      {docSheet(undefined, false)}
    </g>
    <g transform="translate(-2 2) scale(0.92)">
      {docSheet(undefined, false)}
    </g>
  </>,
);

export const Clipboard = icon(
  <>
    <defs>
      <linearGradient id="ic-clip-board" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#a06a35" />
        <stop offset="1" stopColor="#6e4423" />
      </linearGradient>
    </defs>
    <rect x="4.6" y="3.4" width="14.8" height="18" rx="1.8" fill="url(#ic-clip-board)" />
    <rect x="6.4" y="5.4" width="11.2" height="14.2" rx="0.8" fill="#fdf6e3" />
    <path d="M8.6 9.4h6.8M8.6 12.2h6.8M8.6 15h4.6" stroke="#a68d54" strokeWidth="1" strokeLinecap="round" />
    <rect x="8.8" y="1.8" width="6.4" height="3.4" rx="1.2" fill="#aebccb" stroke="#5b6b7d" strokeWidth="0.6" />
    <circle cx="12" cy="3.5" r="0.85" fill="#5b6b7d" />
  </>,
);

export const FileSearch = icon(
  docSheet(
    <>
      <circle cx="13.6" cy="15.4" r="3.1" fill="#bcd6f2" opacity="0.85" stroke="#33629e" strokeWidth="1.1" />
      <path d="M15.9 17.7l2.5 2.5" stroke="#5f3c1f" strokeWidth="1.8" strokeLinecap="round" />
      <ellipse cx="12.6" cy="14.3" rx="1" ry="0.6" fill="#ffffff" opacity="0.8" />
    </>,
    false,
  ),
);

export const Archive = icon(
  <>
    <defs>
      <linearGradient id="ic-box" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#c99a5b" />
        <stop offset="1" stopColor="#96682f" />
      </linearGradient>
    </defs>
    <path d="M3 5.4l2-2.8h14l2 2.8z" fill="#8a5a33" />
    <rect x="3" y="5.4" width="18" height="3.4" rx="0.8" fill="url(#ic-box)" />
    <path d="M4.4 8.8h15.2V20a1.6 1.6 0 0 1-1.6 1.6H6A1.6 1.6 0 0 1 4.4 20z" fill="url(#ic-box)" />
    <rect x="8.4" y="11" width="7.2" height="4.6" rx="0.7" fill="#fdf6e3" />
    <path d="M9.8 12.8h4.4M9.8 14.2h3" stroke="#a68d54" strokeWidth="0.85" strokeLinecap="round" />
    <path d="M4.4 8.8h15.2" stroke="#6e4423" strokeWidth="0.9" />
  </>,
);

export const ArchiveRestore = icon(
  <>
    <path d="M3 5.4l2-2.8h14l2 2.8z" fill="#8a5a33" />
    <rect x="3" y="5.4" width="18" height="3.4" rx="0.8" fill="#b57f3d" />
    <path d="M4.4 8.8h15.2V20a1.6 1.6 0 0 1-1.6 1.6H6A1.6 1.6 0 0 1 4.4 20z" fill="#b57f3d" />
    <path d="M12 18.8v-6M8.9 15.4L12 12.3l3.1 3.1" stroke="#fdf6e3" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </>,
);

export const Layers = icon(
  <>
    <path d="M12 3l9 4.7-9 4.7-9-4.7z" fill="#e9c877" stroke="#9c6d15" strokeWidth="0.6" />
    <path d="M3.8 12.4L12 16.6l8.2-4.2 1.8 1.9L12 19.4l-10-5.1z" fill="#4a7fc1" opacity="0.9" />
    <path d="M3.8 16.2L12 20.4l8.2-4.2 1.8 1.9-10 5.1-10-5.1z" fill="#16283f" opacity="0.92" transform="translate(0 -1.6)" />
  </>,
);

export const Layers3 = icon(
  <>
    <path d="M12 2.6l9.2 4.8L12 12.2 2.8 7.4z" fill="#f0d48a" stroke="#9c6d15" strokeWidth="0.6" />
    <path d="M4 11.6l8 4.2 8-4.2 1.6 1.7L12 18.4l-9.6-5.1z" fill="#57a773" />
    <path d="M4 15.8l8 4.2 8-4.2 1.6 1.7-9.6 5.1-9.6-5.1z" fill="#4a7fc1" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Transfer: download, upload, save                                    */
/* ------------------------------------------------------------------ */

function tray(up: boolean) {
  return (
    <>
      <defs>
        <linearGradient id="ic-tray" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fa1b5" />
          <stop offset="1" stopColor="#5b6b7d" />
        </linearGradient>
      </defs>
      {up ? (
        <path d="M12 2.6L7.4 8h3v5.4h3.2V8h3z" fill="#16283f" />
      ) : (
        <path d="M12 13.4L7.4 7.8h3V2.4h3.2v5.4h3z" fill="#16283f" />
      )}
      <path d="M3.4 14.4h4.4l1.5 2.4h5.4l1.5-2.4h4.4l-1.2 5.4a1.8 1.8 0 0 1-1.8 1.4H6.4a1.8 1.8 0 0 1-1.8-1.4z" fill="url(#ic-tray)" />
      <rect x="8.6" y="16.4" width="6.8" height="1.3" rx="0.65" fill="#39485c" />
    </>
  );
}

export const Download = icon(tray(false));

export const Upload = icon(tray(true));

export const UploadCloud = icon(
  <>
    <defs>
      <linearGradient id="ic-cloud" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fdfdff" />
        <stop offset="1" stopColor="#b9c9dc" />
      </linearGradient>
    </defs>
    <path d="M7 18.6a4.4 4.4 0 0 1-.4-8.8 6 6 0 0 1 11.6 1.3A3.9 3.9 0 0 1 17.4 18.6z" fill="url(#ic-cloud)" stroke="#8fa1b5" strokeWidth="0.7" />
    <path d="M12 17.4v-5.2M9.8 14.2L12 12l2.2 2.2" stroke="#33629e" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </>,
);

export const Save = icon(
  <>
    <defs>
      <linearGradient id="ic-floppy" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#2c4a73" />
        <stop offset="1" stopColor="#0e1c30" />
      </linearGradient>
    </defs>
    <path d="M4.6 3.4h11.6l3.2 3.2v13a1.6 1.6 0 0 1-1.6 1.6H4.6a1.6 1.6 0 0 1-1.6-1.6V5A1.6 1.6 0 0 1 4.6 3.4z" fill="url(#ic-floppy)" />
    <path d="M7 3.4h8.4v4.6a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1z" fill="#aebccb" />
    <rect x="12.4" y="4.2" width="2" height="3.4" rx="0.4" fill="#39485c" />
    <rect x="6.4" y="12.6" width="11.2" height="8.6" rx="0.8" fill="#fdf6e3" />
    <path d="M8.4 15.6h7.2M8.4 18h7.2" stroke="#a68d54" strokeWidth="0.95" strokeLinecap="round" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

function magnifier(extra?: ReactNode) {
  return (
    <>
      <defs>
        <linearGradient id="ic-lens" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d8ecfa" />
          <stop offset="1" stopColor="#7fb2d9" />
        </linearGradient>
      </defs>
      <path d="M14.8 14.8L21 21" stroke="#5f3c1f" strokeWidth="3.1" strokeLinecap="round" />
      <path d="M14.8 14.8L21 21" stroke="#a06a35" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10.4" cy="10.4" r="7.4" fill="url(#ic-lens)" opacity="0.92" />
      <circle cx="10.4" cy="10.4" r="7.4" stroke="#5b6b7d" strokeWidth="1.7" fill="none" />
      <ellipse cx="7.6" cy="7.2" rx="2.5" ry="1.5" fill="#ffffff" opacity="0.75" transform="rotate(-32 7.6 7.2)" />
      {extra}
    </>
  );
}

export const Search = icon(magnifier());

export const SearchCheck = icon(
  magnifier(
    <path d="M7.4 10.6l2.1 2.1 3.9-4.3" stroke="#2f7a4d" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  ),
);

/* ------------------------------------------------------------------ */
/* Padlock                                                             */
/* ------------------------------------------------------------------ */

function padlock(open: boolean) {
  return (
    <>
      <defs>
        <linearGradient id="ic-lock-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0d48a" />
          <stop offset="0.55" stopColor="#d9a83e" />
          <stop offset="1" stopColor="#9c6d15" />
        </linearGradient>
      </defs>
      {open ? (
        <path d="M7.4 10.4V7.2a4.6 4.6 0 0 1 8.9-1.4" stroke="#8fa1b5" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      ) : (
        <path d="M7.4 10.4V7.2a4.6 4.6 0 0 1 9.2 0v3.2" stroke="#8fa1b5" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      )}
      <rect x="4.8" y="10" width="14.4" height="11" rx="2" fill="url(#ic-lock-body)" />
      <rect x="4.8" y="10" width="14.4" height="2.6" rx="1.3" fill="#ffffff" opacity="0.22" />
      <circle cx="12" cy="14.4" r="1.8" fill="#5f430c" />
      <path d="M12 15.6v2.6" stroke="#5f430c" strokeWidth="1.6" strokeLinecap="round" />
    </>
  );
}

export const Lock = icon(padlock(false));

export const LockKeyhole = icon(padlock(false));

export const Unlock = icon(padlock(true));

/* ------------------------------------------------------------------ */
/* Eye                                                                 */
/* ------------------------------------------------------------------ */

function eyeShape(slashed: boolean) {
  return (
    <>
      <defs>
        <radialGradient id="ic-iris" cx="0.38" cy="0.35" r="0.85">
          <stop offset="0" stopColor="#7fb2d9" />
          <stop offset="0.6" stopColor="#33629e" />
          <stop offset="1" stopColor="#1d3a5f" />
        </radialGradient>
      </defs>
      <path d="M2.2 12c2.7-4.3 6-6.5 9.8-6.5s7.1 2.2 9.8 6.5c-2.7 4.3-6 6.5-9.8 6.5s-7.1-2.2-9.8-6.5z" fill="#fffdf6" stroke="#8fa1b5" strokeWidth="0.9" />
      <circle cx="12" cy="12" r="3.6" fill="url(#ic-iris)" />
      <circle cx="12" cy="12" r="1.7" fill="#10161f" />
      <circle cx="10.8" cy="10.6" r="0.85" fill="#ffffff" />
      {slashed ? <path d="M4 20.4L20 3.6" stroke="#a02c2c" strokeWidth="2.1" strokeLinecap="round" /> : null}
    </>
  );
}

export const Eye = icon(eyeShape(false));

export const EyeOff = icon(eyeShape(true));

/* ------------------------------------------------------------------ */
/* Editing tools                                                       */
/* ------------------------------------------------------------------ */

export const Scissors = icon(
  <>
    <defs>
      <linearGradient id="ic-blade" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#e6edf4" />
        <stop offset="1" stopColor="#8fa1b5" />
      </linearGradient>
    </defs>
    <path d="M5.4 4.2L19 17.4l-1.7 1.2L4.6 6.4z" fill="url(#ic-blade)" stroke="#5b6b7d" strokeWidth="0.5" />
    <path d="M18.6 4.2L5 17.4l1.7 1.2L19.4 6.4z" fill="url(#ic-blade)" stroke="#5b6b7d" strokeWidth="0.5" />
    <circle cx="12" cy="11.6" r="0.95" fill="#39485c" />
    <circle cx="5.2" cy="19" r="2.2" fill="none" stroke="#a02c2c" strokeWidth="1.7" />
    <circle cx="18.8" cy="19" r="2.2" fill="none" stroke="#a02c2c" strokeWidth="1.7" />
  </>,
);

function circularArrows(ccw: boolean) {
  const d1 = ccw
    ? "M19.6 8.2A8.4 8.4 0 0 0 5 7.6"
    : "M4.4 8.2A8.4 8.4 0 0 1 19 7.6";
  const d2 = ccw
    ? "M4.4 15.8A8.4 8.4 0 0 0 19 16.4"
    : "M19.6 15.8A8.4 8.4 0 0 1 5 16.4";
  return (
    <>
      <defs>
        <linearGradient id="ic-cycle" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0d48a" />
          <stop offset="1" stopColor="#b57f1c" />
        </linearGradient>
      </defs>
      <path d={d1} stroke="url(#ic-cycle)" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      <path d={d2} stroke="#33629e" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      {ccw ? (
        <>
          <path d="M3.4 3.4v4.6h4.6" fill="none" stroke="#b57f1c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(0.8 0.4)" />
          <path d="M20.6 20.6v-4.6h-4.6" fill="none" stroke="#33629e" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(-0.8 -0.4)" />
        </>
      ) : (
        <>
          <path d="M20.6 3.4v4.6h-4.6" fill="none" stroke="#b57f1c" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(-0.8 0.4)" />
          <path d="M3.4 20.6v-4.6h4.6" fill="none" stroke="#33629e" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" transform="translate(0.8 -0.4)" />
        </>
      )}
    </>
  );
}

export const RefreshCcw = icon(circularArrows(true));

export const RotateCcw = icon(circularArrows(true));

export const Expand = icon(
  <>
    {docSheet(undefined, false)}
    <path d="M17.8 2.2h3.4v3.4M21.2 2.2l-3 3M6.2 21.8H2.8v-3.4M2.8 21.8l3-3" stroke="#16283f" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" transform="translate(0.4 0.4) scale(0.96)" />
  </>,
);

export const Focus = icon(
  <>
    <circle cx="12" cy="12" r="7.6" fill="#fdf6e3" stroke="#16283f" strokeWidth="1.6" />
    <circle cx="12" cy="12" r="4.4" fill="none" stroke="#a02c2c" strokeWidth="1.9" />
    <circle cx="12" cy="12" r="1.5" fill="#16283f" />
    <path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3" stroke="#16283f" strokeWidth="1.7" strokeLinecap="round" />
  </>,
);

export const Target = icon(
  <>
    <circle cx="11" cy="13" r="8.4" fill="#fdf6e3" stroke="#c9ab72" strokeWidth="0.7" />
    <circle cx="11" cy="13" r="6.2" fill="#d95f4b" />
    <circle cx="11" cy="13" r="4" fill="#fdf6e3" />
    <circle cx="11" cy="13" r="2" fill="#a02c2c" />
    <path d="M11 13L19.4 4.6" stroke="#5f3c1f" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M19.4 4.6l-3.4.2 2.4-2.4c1.3-.4 2.6-.2 3.7.6-.2 1.3-.9 2.4-2 3.2z" fill="#2f7a4d" transform="translate(-1.2 1)" />
    <path d="M19.4 4.6l.4 3.2 2-2.2" fill="#57a773" transform="translate(-1.2 1)" />
  </>,
);

export const Compass = icon(
  <>
    <defs>
      <linearGradient id="ic-compass-rim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0d48a" />
        <stop offset="1" stopColor="#9c6d15" />
      </linearGradient>
    </defs>
    <circle cx="12" cy="12.6" r="9" fill="url(#ic-compass-rim)" />
    <circle cx="12" cy="12.6" r="7.4" fill="#fdf6e3" />
    <path d="M15.8 8.6l-1.9 4.9-4.9 1.9 1.9-4.9z" fill="#d9c08f" />
    <path d="M15.8 8.6l-3.9 3.9-1.9-1.9z" fill="#a02c2c" />
    <path d="M8.2 16.6l3.9-3.9 1.9 1.9z" fill="#16283f" />
    <circle cx="12" cy="12.6" r="1.1" fill="#5f430c" />
    <rect x="10.4" y="0.8" width="3.2" height="2.2" rx="1" fill="#9c6d15" />
    <path d="M12 5.4v1.4M12 18.4v1.4M5.4 12.6h1.4M18.4 12.6h1.4" stroke="#8a6d3b" strokeWidth="0.9" strokeLinecap="round" />
  </>,
);

export const Clock3 = icon(
  <>
    <circle cx="12" cy="12" r="9.2" fill="#aebccb" />
    <circle cx="12" cy="12" r="7.6" fill="#fdf6e3" />
    <path d="M12 6.8V12l3.4 2" stroke="#16283f" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <circle cx="12" cy="12" r="1" fill="#a02c2c" />
    <path d="M12 4.9v1.3M12 17.8v1.3M4.9 12h1.3M17.8 12h1.3" stroke="#8a6d3b" strokeWidth="1" strokeLinecap="round" />
    <ellipse cx="8.8" cy="6.6" rx="2.4" ry="1.2" fill="#ffffff" opacity="0.5" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Globe, heart, rainbow                                               */
/* ------------------------------------------------------------------ */

function globeBody() {
  return (
    <>
      <defs>
        <radialGradient id="ic-globe" cx="0.35" cy="0.3" r="0.95">
          <stop offset="0" stopColor="#8fc3ee" />
          <stop offset="0.55" stopColor="#4a7fc1" />
          <stop offset="1" stopColor="#2c4f80" />
        </radialGradient>
      </defs>
      <circle cx="12" cy="12" r="9" fill="url(#ic-globe)" />
      <path d="M3.2 9.2h17.6M3.2 14.8h17.6M12 3c-4.8 5-4.8 13 0 18M12 3c4.8 5 4.8 13 0 18" stroke="#d8ecfa" strokeWidth="0.85" fill="none" opacity="0.75" />
      <path d="M5.6 6.4c1.8 1 3.4.6 4.4-.6M15.8 17.8c1.4-.4 2.4-1.4 2.8-2.8" stroke="#57a773" strokeWidth="1.7" strokeLinecap="round" fill="none" opacity="0.85" />
      <ellipse cx="8.2" cy="6.4" rx="2.6" ry="1.5" fill="#ffffff" opacity="0.35" />
    </>
  );
}

export const Globe2 = icon(globeBody());

export const Languages = icon(
  <>
    <g transform="translate(-2.4 -2.4) scale(0.82)">{globeBody()}</g>
    <g>
      <circle cx="17.2" cy="17.2" r="5" fill="#16283f" stroke="#fdf6e3" strokeWidth="1" />
      <path d="M14.9 19.4l2.3-4.8 2.3 4.8M15.7 17.9h3M14.4 15.2c.8 1 1.9 1.7 3.2 2M19.9 15.2c-.8 1-1.9 1.7-3.2 2" stroke="#f0d48a" strokeWidth="0.95" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
  </>,
);

export const Heart = icon(
  <>
    <defs>
      <linearGradient id="ic-heart" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#e8735f" />
        <stop offset="1" stopColor="#a02c2c" />
      </linearGradient>
    </defs>
    <path d="M12 20.6S3.4 15.4 3.4 9.6C3.4 6.5 5.8 4.4 8.4 4.4c1.5 0 2.9.7 3.6 1.9.7-1.2 2.1-1.9 3.6-1.9 2.6 0 5 2.1 5 5.2 0 5.8-8.6 11-8.6 11z" fill="url(#ic-heart)" />
    <ellipse cx="7.6" cy="8" rx="2" ry="1.3" fill="#ffffff" opacity="0.4" transform="rotate(-24 7.6 8)" />
  </>,
);

export const Rainbow = icon(
  <>
    <path d="M3.4 17.4a8.6 8.6 0 0 1 17.2 0" stroke="#d95f4b" strokeWidth="2.2" fill="none" />
    <path d="M5.8 17.4a6.2 6.2 0 0 1 12.4 0" stroke="#ef9b2d" strokeWidth="2.2" fill="none" />
    <path d="M8.2 17.4a3.8 3.8 0 0 1 7.6 0" stroke="#57a773" strokeWidth="2.2" fill="none" />
    <path d="M10.4 17.4a1.6 1.6 0 0 1 3.2 0" stroke="#4a7fc1" strokeWidth="2" fill="none" />
    <g fill="#fdf6e3" stroke="#c9d4e2" strokeWidth="0.7">
      <path d="M1.8 20.4a2.9 2.9 0 0 1 .6-5.7 3.6 3.6 0 0 1 6.9 1 2.6 2.6 0 0 1-1 4.7z" />
      <path d="M15.5 20.4a2.9 2.9 0 0 0-.6-5.7 3.6 3.6 0 0 0-6.9 1 2.6 2.6 0 0 0 1 4.7z" transform="translate(7 0)" />
    </g>
  </>,
);

/* ------------------------------------------------------------------ */
/* Trust marks: shield, badges, help, warning                          */
/* ------------------------------------------------------------------ */

export const ShieldCheck = icon(
  <>
    <defs>
      <linearGradient id="ic-shield" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2c4a73" />
        <stop offset="1" stopColor="#0a1424" />
      </linearGradient>
    </defs>
    <path d="M12 2.4l7.6 2.8v6c0 5-3.2 8.6-7.6 10.4C7.6 19.8 4.4 16.2 4.4 11.2v-6z" fill="url(#ic-shield)" stroke="#c9992e" strokeWidth="0.9" />
    <path d="M8.4 11.8l2.5 2.5 4.7-5.2" stroke="#f0d48a" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <ellipse cx="8.6" cy="5.8" rx="2.2" ry="1.2" fill="#ffffff" opacity="0.18" />
  </>,
);

export const BadgeCheck = icon(
  <>
    <g fill="#c9992e">
      <path d="M12 1.8l1.5 2.2 2.6-.4 1 2.5 2.5 1-.4 2.6L21.4 12l-2.2 1.5.4 2.6-2.5 1-1 2.5-2.6-.4L12 21.4l-1.5-2.2-2.6.4-1-2.5-2.5-1 .4-2.6L2.6 12l2.2-1.5-.4-2.6 2.5-1 1-2.5 2.6.4z" />
    </g>
    <circle cx="12" cy="12" r="6.4" fill="#2f7a4d" />
    <path d="M8.8 12.2l2.2 2.2 4.2-4.6" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </>,
);

export const CheckCircle2 = icon(
  <>
    <circle cx="12" cy="12" r="9.2" fill="#2f7a4d" />
    <circle cx="12" cy="12" r="9.2" fill="none" stroke="#1e5636" strokeWidth="1" />
    <ellipse cx="8.6" cy="6.8" rx="3" ry="1.7" fill="#ffffff" opacity="0.25" />
    <path d="M7.6 12.4l3 3 5.8-6.4" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </>,
);

export const CircleHelp = icon(
  <>
    {/* A real lifebuoy: ivory ring with four red straps and a navy badge. */}
    <circle cx="12" cy="12" r="9.3" fill="#fdf6e3" stroke="#c9ab72" strokeWidth="0.8" />
    <circle cx="12" cy="12" r="5.1" fill="none" stroke="#c9ab72" strokeWidth="0.8" />
    <path d="M5.1 5.1a9.3 9.3 0 0 1 3.9-2l.9 3.9a5.1 5.1 0 0 0-2 1.1zM18.9 5.1a9.3 9.3 0 0 0-3.9-2L14.1 7a5.1 5.1 0 0 1 2 1.1zM5.1 18.9a9.3 9.3 0 0 0 3.9 2l.9-3.9a5.1 5.1 0 0 1-2-1.1zM18.9 18.9a9.3 9.3 0 0 1-3.9 2l-.9-3.9a5.1 5.1 0 0 0 2-1.1z" fill="#d95f4b" />
    <circle cx="12" cy="12" r="3.1" fill="#16283f" />
    <text x="12" y="15.1" textAnchor="middle" fontSize="6.4" fontWeight="700" fill="#fdf6e3" fontFamily="Georgia, serif">?</text>
  </>,
);

export const AlertTriangle = icon(
  <>
    <defs>
      <linearGradient id="ic-warn" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f6dd8f" />
        <stop offset="1" stopColor="#d9a83e" />
      </linearGradient>
    </defs>
    <path d="M12 3.2L22 20a1.4 1.4 0 0 1-1.2 2.1H3.2A1.4 1.4 0 0 1 2 20z" fill="url(#ic-warn)" stroke="#9c6d15" strokeWidth="0.9" strokeLinejoin="round" />
    <path d="M12 9.4v5" stroke="#5f430c" strokeWidth="2.1" strokeLinecap="round" />
    <circle cx="12" cy="17.6" r="1.25" fill="#5f430c" />
  </>,
);

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

function bust(x: number, scale: number, shirt: string, shirtDark: string) {
  return (
    <g transform={`translate(${x} 0) scale(${scale})`}>
      <path d="M12 13.4c-4.3 0-7.6 2.4-8.4 6.2-.2 1 .6 1.9 1.6 1.9h13.6c1 0 1.8-.9 1.6-1.9-.8-3.8-4.1-6.2-8.4-6.2z" fill={shirt} />
      <path d="M12 13.4c-1.5 0-2.9.3-4.1.9l4.1 3 4.1-3a9.4 9.4 0 0 0-4.1-.9z" fill={shirtDark} />
      <path d="M10.2 13.6h3.6l-1.8 2.4z" fill="#fdf6e3" />
      <circle cx="12" cy="8" r="4.6" fill="#c98d5e" />
      <path d="M7.4 8a4.6 4.6 0 0 1 9.2 0c0-.4 0-.8-.1-1.1-1.5.3-3-.1-4.5-1-1.3.8-2.9 1.2-4.5 1 0 .3-.1.7-.1 1.1z" fill="#2b2118" />
      <ellipse cx="10.2" cy="6" rx="1.4" ry="0.9" fill="#ffffff" opacity="0.25" />
    </g>
  );
}

export const UserRound = icon(bust(0, 1, "#16283f", "#0a1424"));

export const UserPlus = icon(
  <>
    {bust(-1.6, 0.94, "#16283f", "#0a1424")}
    <circle cx="18.4" cy="17.8" r="4" fill="#2f7a4d" stroke="#fdf6e3" strokeWidth="1.1" />
    <path d="M18.4 15.6v4.4M16.2 17.8h4.4" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
  </>,
);

export const Users = icon(
  <>
    <g transform="translate(-4.4 1.4) scale(0.86)" opacity="0.8">
      {bust(0, 1, "#33629e", "#24476e")}
    </g>
    <g transform="translate(4.6 1.4) scale(0.86)" opacity="0.8">
      {bust(0, 1, "#7a4a21", "#57350f")}
    </g>
    <g transform="translate(0 2.6) scale(0.94)">
      {bust(0, 1, "#16283f", "#0a1424")}
    </g>
  </>,
);

export const UsersRound = icon(bust(0, 1, "#33629e", "#24476e"));

/* ------------------------------------------------------------------ */
/* Doors, mail, messages                                               */
/* ------------------------------------------------------------------ */

function door(arrowIn: boolean) {
  return (
    <>
      <defs>
        <linearGradient id="ic-door" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#a06a35" />
          <stop offset="1" stopColor="#6e4423" />
        </linearGradient>
      </defs>
      <path d="M5 21.6V4.2A1.8 1.8 0 0 1 6.8 2.4h7.4A1.8 1.8 0 0 1 16 4.2v17.4" fill="none" stroke="#5f3c1f" strokeWidth="1.9" />
      <path d="M7.2 21.6V5.4h6.6v16.2z" fill="url(#ic-door)" />
      <circle cx="12.2" cy="12.6" r="0.85" fill="#e9c877" />
      {arrowIn ? (
        <path d="M21.4 12.2H13M16.8 8l-3.8 4.2 3.8 4.2" stroke="#16283f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" transform="translate(-1.4 0)" />
      ) : (
        <path d="M3.4 12.2h8.4M8 8l3.8 4.2L8 16.4" stroke="#16283f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" transform="translate(1 0)" />
      )}
    </>
  );
}

export const LogIn = icon(door(true));

export const LogOut = icon(door(false));

function envelope(extra?: ReactNode) {
  return (
    <>
      <defs>
        <linearGradient id="ic-env" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf6" />
          <stop offset="1" stopColor="#e8d5ab" />
        </linearGradient>
      </defs>
      <rect x="2.6" y="5" width="18.8" height="14" rx="1.6" fill="url(#ic-env)" stroke="#c9ab72" strokeWidth="0.8" />
      <path d="M2.8 6.2l9.2 7 9.2-7" stroke="#a68d54" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      <path d="M2.6 19l7.4-6.4M21.4 19l-7.4-6.4" stroke="#d9c08f" strokeWidth="1" fill="none" />
      {extra}
    </>
  );
}

export const Mail = icon(envelope());

export const MailPlus = icon(
  envelope(
    <g>
      <circle cx="18.6" cy="17.6" r="3.8" fill="#2f7a4d" stroke="#fdf6e3" strokeWidth="1" />
      <path d="M18.6 15.5v4.2M16.5 17.6h4.2" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" />
    </g>,
  ),
);

export const Send = icon(
  <>
    <defs>
      <linearGradient id="ic-plane" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fdf6e3" />
        <stop offset="1" stopColor="#d9c08f" />
      </linearGradient>
    </defs>
    <path d="M21.4 2.8L3 10.6l6.8 3 2.4 7.2 3.4-5.4 5.8 3.4z" fill="url(#ic-plane)" stroke="#a68d54" strokeWidth="0.7" strokeLinejoin="round" />
    <path d="M9.8 13.6l11.6-10.8M12.2 20.8l3.4-5.4" stroke="#a68d54" strokeWidth="0.9" fill="none" />
    <path d="M9.8 13.6l2.4 7.2 3.4-5.4z" fill="#e8d5ab" />
  </>,
);

export const MessageSquarePlus = icon(
  <>
    <defs>
      <linearGradient id="ic-bubble" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fdf6e3" />
        <stop offset="1" stopColor="#e8d5ab" />
      </linearGradient>
    </defs>
    <path d="M4 3.4h16a1.8 1.8 0 0 1 1.8 1.8v10.2a1.8 1.8 0 0 1-1.8 1.8H12l-5 4v-4H4a1.8 1.8 0 0 1-1.8-1.8V5.2A1.8 1.8 0 0 1 4 3.4z" fill="url(#ic-bubble)" stroke="#c9ab72" strokeWidth="0.8" />
    <path d="M12 7.4v6M9 10.4h6" stroke="#16283f" strokeWidth="1.8" strokeLinecap="round" />
  </>,
);

export const Bug = icon(
  <>
    <path d="M7.4 9.4L3.6 6.8M7 13l-3.8-.4M7.4 16.8l-3.6 2.4M16.6 9.4l3.8-2.6M17 13l3.8-.4M16.6 16.8l3.6 2.4" stroke="#2b2118" strokeWidth="1.4" strokeLinecap="round" />
    <ellipse cx="12" cy="13.4" rx="5.2" ry="6" fill="#c93a2e" />
    <ellipse cx="12" cy="13.4" rx="5.2" ry="6" fill="none" stroke="#7e1f16" strokeWidth="0.8" />
    <path d="M12 8v11.2" stroke="#7e1f16" strokeWidth="1.1" />
    <circle cx="12" cy="6.4" r="2.7" fill="#2b2118" />
    <circle cx="9.4" cy="11.4" r="0.95" fill="#2b2118" />
    <circle cx="14.8" cy="13.4" r="1.15" fill="#2b2118" />
    <circle cx="9.6" cy="16.4" r="1.05" fill="#2b2118" />
    <ellipse cx="9.8" cy="10" rx="1.5" ry="2.2" fill="#ffffff" opacity="0.28" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Business and media objects                                          */
/* ------------------------------------------------------------------ */

export const BriefcaseBusiness = icon(
  <>
    <defs>
      <linearGradient id="ic-case" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#a06a35" />
        <stop offset="1" stopColor="#6e4423" />
      </linearGradient>
    </defs>
    <path d="M8.6 6.6V5a2 2 0 0 1 2-2h2.8a2 2 0 0 1 2 2v1.6" fill="none" stroke="#5f3c1f" strokeWidth="1.8" />
    <rect x="2.8" y="6.4" width="18.4" height="13.8" rx="2" fill="url(#ic-case)" />
    <rect x="2.8" y="11.6" width="18.4" height="2" fill="#5f3c1f" opacity="0.55" />
    <rect x="5.4" y="6.4" width="1.8" height="13.8" fill="#5f3c1f" opacity="0.35" />
    <rect x="16.8" y="6.4" width="1.8" height="13.8" fill="#5f3c1f" opacity="0.35" />
    <rect x="9.6" y="10.8" width="4.8" height="3.4" rx="0.8" fill="#e9c877" stroke="#8a5f14" strokeWidth="0.7" />
    <circle cx="12" cy="12.5" r="0.8" fill="#8a5f14" />
  </>,
);

export const Headphones = icon(
  <>
    <path d="M4 17.6v-3.4a8 8 0 0 1 16 0v3.4" fill="none" stroke="#16283f" strokeWidth="2.6" strokeLinecap="round" />
    <rect x="2.8" y="14.4" width="4.6" height="7" rx="2" fill="#c9992e" stroke="#8a5f14" strokeWidth="0.7" />
    <rect x="16.6" y="14.4" width="4.6" height="7" rx="2" fill="#c9992e" stroke="#8a5f14" strokeWidth="0.7" />
    <rect x="4" y="16" width="2.2" height="3.8" rx="1" fill="#8a5f14" opacity="0.6" />
    <rect x="17.8" y="16" width="2.2" height="3.8" rx="1" fill="#8a5f14" opacity="0.6" />
  </>,
);

export const Megaphone = icon(
  <>
    <defs>
      <linearGradient id="ic-mega" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#e8735f" />
        <stop offset="1" stopColor="#a02c2c" />
      </linearGradient>
    </defs>
    <path d="M3.4 10.2v3.6a1.4 1.4 0 0 0 1.4 1.4h1.8l9.8 4.6a1 1 0 0 0 1.4-.9V5.1a1 1 0 0 0-1.4-.9L6.6 8.8H4.8a1.4 1.4 0 0 0-1.4 1.4z" fill="url(#ic-mega)" />
    <ellipse cx="17.8" cy="12" r="1.1" ry="7" fill="#d95f4b" opacity="0.0" />
    <path d="M6.6 15.2l1.2 5a1.4 1.4 0 0 0 1.7 1l1.9-.5-1.3-5.5z" fill="#16283f" />
    <path d="M20.4 8.6a5.4 5.4 0 0 1 0 6.8M22 6.4a8.6 8.6 0 0 1 0 11.2" stroke="#c9992e" strokeWidth="1.5" strokeLinecap="round" fill="none" />
  </>,
);

export const MonitorSmartphone = icon(
  <>
    <rect x="2" y="3.6" width="15.4" height="11" rx="1.4" fill="#16283f" />
    <rect x="3.4" y="5" width="12.6" height="8.2" fill="#7fb2d9" />
    <path d="M3.4 13.2l4.4-4.6 3 2.6 5.2-5v7z" fill="#4a7fc1" />
    <path d="M8.4 14.6v2.6M5.6 19.8h6.4M8.4 17.2v2.6" stroke="#5b6b7d" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="16" y="9.6" width="5.6" height="10.6" rx="1.4" fill="#0a1424" stroke="#8fa1b5" strokeWidth="0.7" />
    <rect x="17.1" y="11.4" width="3.4" height="6.4" fill="#e9c877" />
    <circle cx="18.8" cy="18.9" r="0.6" fill="#8fa1b5" />
  </>,
);

export const CircleDollarSign = icon(
  <>
    <defs>
      <radialGradient id="ic-coin" cx="0.36" cy="0.32" r="0.95">
        <stop offset="0" stopColor="#f6dd8f" />
        <stop offset="0.65" stopColor="#d9a83e" />
        <stop offset="1" stopColor="#9c6d15" />
      </radialGradient>
    </defs>
    <circle cx="12" cy="12" r="9.2" fill="url(#ic-coin)" stroke="#8a5f14" strokeWidth="0.9" />
    <circle cx="12" cy="12" r="6.9" fill="none" stroke="#8a5f14" strokeWidth="0.7" opacity="0.65" />
    <path d="M12 6.8v10.4M14.6 8.6c-.6-.6-1.5-.9-2.6-.9-1.6 0-2.7.8-2.7 2 0 2.7 5.6 1.4 5.6 4.1 0 1.2-1.2 2-2.9 2-1.1 0-2.1-.4-2.8-1" stroke="#5f430c" strokeWidth="1.5" strokeLinecap="round" fill="none" />
  </>,
);

export const Dna = icon(
  <>
    <path d="M7 3c0 5 10 6 10 11M17 3c0 5-10 6-10 11M7 14c0 3 2 5 4 7M17 14c0 3-2 5-4 7" stroke="#33629e" strokeWidth="1.9" strokeLinecap="round" fill="none" transform="translate(0 -0.6)" />
    <path d="M7.6 6.4h8.8M7.6 17.6h8.8M9.4 11.4h5.2" stroke="#c9992e" strokeWidth="1.7" strokeLinecap="round" transform="translate(0 -0.6)" />
    <path d="M7 2.4c0 5 10 6 10 11" stroke="#57a773" strokeWidth="1.9" strokeLinecap="round" fill="none" transform="translate(0 -0.6)" opacity="0.85" />
  </>,
);

export const Braces = icon(
  <>
    <rect x="2.8" y="2.8" width="18.4" height="18.4" rx="3" fill="#16283f" />
    <path d="M9.4 7.4c-1.8 0-2.4.9-2.4 2.6v1.2c0 1.2-.4 1.9-1.4 2.2 1 .3 1.4 1 1.4 2.2v1.2c0 1.7.6 2.6 2.4 2.6M14.6 7.4c1.8 0 2.4.9 2.4 2.6v1.2c0 1.2.4 1.9 1.4 2.2-1 .3-1.4 1-1.4 2.2v1.2c0 1.7-.6 2.6-2.4 2.6" stroke="#e9c877" strokeWidth="1.6" strokeLinecap="round" fill="none" transform="translate(0 -1.4)" />
  </>,
);

export const Clapperboard = icon(
  <>
    <g transform="rotate(-7 12 5)">
      <rect x="2.8" y="3" width="18.4" height="4.4" rx="0.9" fill="#2b3440" />
      <path d="M5.4 3l2.6 4.4h3L8.4 3zM11.8 3l2.6 4.4h3L14.8 3zM18.2 3l2 3.4v1h-1.4L16.6 3z" fill="#fdf6e3" />
    </g>
    <rect x="2.8" y="8.6" width="18.4" height="11.8" rx="1.2" fill="#39485c" />
    <path d="M5.4 12.4h9M5.4 15.8h12.4M5.4 19.2h7" stroke="#aebccb" strokeWidth="1.1" strokeLinecap="round" />
  </>,
);

export const ImageIcon = icon(
  <>
    <rect x="3" y="3.6" width="18" height="16.8" rx="1.6" fill="#8a5a33" />
    <rect x="4.6" y="5.2" width="14.8" height="13.6" fill="#bcd6f2" />
    <circle cx="9" cy="9.4" r="1.7" fill="#ef9b2d" />
    <path d="M4.6 18.8l5.2-5.6 3.4 3.4 2.6-2.6 3.6 4z" fill="#2f7a4d" />
    <path d="M4.6 18.8l5.2-5.6 2 2-4.6 3.6z" fill="#57a773" />
  </>,
);

export const Lightbulb = icon(
  <>
    <defs>
      <radialGradient id="ic-bulb" cx="0.4" cy="0.32" r="0.9">
        <stop offset="0" stopColor="#fdf3c4" />
        <stop offset="0.6" stopColor="#f2c14e" />
        <stop offset="1" stopColor="#d98a1c" />
      </radialGradient>
    </defs>
    <path d="M12 2.6a6.8 6.8 0 0 1 3.9 12.3c-.8.5-1.2 1.1-1.3 2H9.4c-.1-.9-.5-1.5-1.3-2A6.8 6.8 0 0 1 12 2.6z" fill="url(#ic-bulb)" stroke="#b57f1c" strokeWidth="0.7" />
    <path d="M10.4 11.6c.4-1.8 1-3 1.6-4.4.6 1.4 1.2 2.6 1.6 4.4" stroke="#b57f1c" strokeWidth="0.9" fill="none" strokeLinecap="round" />
    <rect x="9.2" y="17.4" width="5.6" height="1.7" rx="0.7" fill="#8fa1b5" />
    <rect x="9.2" y="19.4" width="5.6" height="1.7" rx="0.7" fill="#5b6b7d" />
    <ellipse cx="9.2" cy="6.2" rx="1.7" ry="2.4" fill="#ffffff" opacity="0.55" transform="rotate(-18 9.2 6.2)" />
  </>,
);

export const Presentation = icon(
  <>
    <rect x="3.4" y="2.8" width="17.2" height="12.4" rx="1.2" fill="#8a5a33" />
    <rect x="4.8" y="4.2" width="14.4" height="9.6" fill="#fdf6e3" />
    <path d="M6.8 11.8l3.4-3.2 2.6 1.8 4.2-4" stroke="#33629e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    <path d="M8.4 15.2L6 21M15.6 15.2L18 21M12 15.2v3" stroke="#5f3c1f" strokeWidth="1.6" strokeLinecap="round" />
  </>,
);

export const PackageCheck = icon(
  <>
    <defs>
      <linearGradient id="ic-parcel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#c99a5b" />
        <stop offset="1" stopColor="#96682f" />
      </linearGradient>
    </defs>
    <path d="M12 2.8l8.4 4.4v9.6L12 21.2l-8.4-4.4V7.2z" fill="url(#ic-parcel)" />
    <path d="M3.6 7.2L12 11.6l8.4-4.4M12 11.6v9.6" stroke="#6e4423" strokeWidth="1" fill="none" />
    <path d="M7.8 5L16.2 9.4" stroke="#6e4423" strokeWidth="1" opacity="0.7" />
    <path d="M8.6 15.4l2.3 2.3 4.3-4.7" stroke="#fdf6e3" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" transform="translate(0.6 -0.4)" />
  </>,
);

export const Tags = icon(
  <>
    <defs>
      <linearGradient id="ic-tag" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f0d48a" />
        <stop offset="1" stopColor="#c9992e" />
      </linearGradient>
    </defs>
    <path d="M3 3h8.2L21 12.8a2 2 0 0 1 0 2.8l-5.4 5.4a2 2 0 0 1-2.8 0L3 11.2z" fill="url(#ic-tag)" stroke="#9c6d15" strokeWidth="0.8" strokeLinejoin="round" />
    <circle cx="8" cy="8" r="1.9" fill="#fdf6e3" stroke="#9c6d15" strokeWidth="0.8" />
    <path d="M13.4 12.4l3.4 3.4M11.8 10.8l3.4 3.4" stroke="#8a5f14" strokeWidth="1.3" strokeLinecap="round" opacity="0.75" />
  </>,
);

export const Trash2 = icon(
  <>
    <defs>
      <linearGradient id="ic-bin" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#aebccb" />
        <stop offset="0.5" stopColor="#8fa1b5" />
        <stop offset="1" stopColor="#5f7186" />
      </linearGradient>
    </defs>
    <path d="M9.4 4.4a1.6 1.6 0 0 1 1.6-1.6h2a1.6 1.6 0 0 1 1.6 1.6" fill="none" stroke="#5b6b7d" strokeWidth="1.6" />
    <rect x="3.4" y="4.6" width="17.2" height="2.2" rx="1" fill="#39485c" />
    <path d="M5.4 6.8h13.2l-1 12.4a2 2 0 0 1-2 1.8H8.4a2 2 0 0 1-2-1.8z" fill="url(#ic-bin)" />
    <path d="M9.2 9.6l.5 8.4M12 9.6v8.4M14.8 9.6l-.5 8.4" stroke="#4a5a6d" strokeWidth="1.1" strokeLinecap="round" />
  </>,
);

export const LoaderCircle = icon(
  <>
    <path d="M20.4 12a8.4 8.4 0 1 1-2.5-6" stroke="#c9992e" strokeWidth="2.8" strokeLinecap="round" fill="none" />
    <path d="M20.4 12a8.4 8.4 0 0 0-2.5-6" stroke="#16283f" strokeWidth="2.8" strokeLinecap="round" fill="none" opacity="0.35" />
  </>,
);

/* ------------------------------------------------------------------ */
/* Simple glyphs (kept clean by design: checks, chevrons, arrows)      */
/* ------------------------------------------------------------------ */

function glyph(path: ReactNode, filled = false) {
  return (
    <>
      {filled ? (
        <g fill="currentColor">{path}</g>
      ) : (
        <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          {path}
        </g>
      )}
    </>
  );
}

export const Check = icon(glyph(<path d="M4.5 12.6l5 5L19.5 6.8" />));

export const X = icon(glyph(<path d="M5.5 5.5l13 13M18.5 5.5l-13 13" />));

export const Plus = icon(glyph(<path d="M12 4.5v15M4.5 12h15" />));

export const ChevronDown = icon(glyph(<path d="M5 9.5l7 7 7-7" />));

export const ChevronLeft = icon(glyph(<path d="M14.5 5L7.5 12l7 7" />));

export const ChevronRight = icon(glyph(<path d="M9.5 5l7 7-7 7" />));

export const ArrowLeft = icon(glyph(<path d="M20 12H4.5M10 5.5L4 12l6 6.5" />));

export const ArrowRight = icon(glyph(<path d="M4 12h15.5M14 5.5L20 12l-6 6.5" />));

export const ArrowUpRight = icon(glyph(<path d="M6 18L18 6M8.5 6H18v9.5" />));

export const CornerDownLeft = icon(glyph(<path d="M9.5 5L4 10.5l5.5 5.5M4.5 10.5H16a4 4 0 0 1 4 4V19" />));

export const Menu = icon(
  glyph(
    <>
      <path d="M4 6.5h16" />
      <path d="M4 12h16" />
      <path d="M4 17.5h16" />
    </>,
  ),
);

export const MoreVertical = icon(
  glyph(
    <>
      <circle cx="12" cy="5" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.15" fill="currentColor" stroke="none" />
    </>,
    true,
  ),
);

export const Command = icon(
  <>
    <rect x="3" y="3" width="18" height="18" rx="4" fill="#16283f" />
    <path
      d="M8.2 15.8a2.3 2.3 0 1 1 2.3-2.3h3a2.3 2.3 0 1 0-2.3-2.3v7.4a2.3 2.3 0 1 1-2.3-2.3h3a2.3 2.3 0 1 0 2.3 2.3v-7.4"
      transform="translate(0 -1.6) scale(0.94) translate(0.7 0.7)"
      stroke="#e9c877"
      strokeWidth="1.5"
      fill="none"
      strokeLinecap="round"
    />
  </>,
);

function panelGlyph(side: "left" | "right", open: boolean) {
  const chevron =
    side === "left" ? (
      <path d={open ? "M10.6 9.4l-2 2.6 2 2.6" : "M10 9.4l2 2.6-2 2.6"} stroke="#16283f" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    ) : (
      <path d={open ? "M13.4 9.4l2 2.6-2 2.6" : "M14 9.4l-2 2.6 2 2.6"} stroke="#16283f" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    );
  return (
    <>
      <rect x="3" y="4.6" width="18" height="14.8" rx="2" fill="#fdf6e3" stroke="#8fa1b5" strokeWidth="1.2" />
      {side === "left" ? (
        <path d="M3 6.6a2 2 0 0 1 2-2h3.4v14.8H5a2 2 0 0 1-2-2z" fill="#16283f" />
      ) : (
        <path d="M21 6.6a2 2 0 0 0-2-2h-3.4v14.8H19a2 2 0 0 0 2-2z" fill="#16283f" />
      )}
      {chevron}
    </>
  );
}

export const PanelLeftClose = icon(panelGlyph("left", false));

export const PanelLeftOpen = icon(panelGlyph("left", true));

export const PanelRightClose = icon(panelGlyph("right", false));

export const PanelRightOpen = icon(panelGlyph("right", true));

/* ------------------------------------------------------------------ */
/* Branded file icons: PDF and DOCX documents                          */
/* ------------------------------------------------------------------ */

function brandedDoc(band: string, bandDark: string, label: string) {
  return (
    <>
      <defs>
        <linearGradient id={`ic-doc-${label}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf6" />
          <stop offset="1" stopColor="#eee0bd" />
        </linearGradient>
      </defs>
      <path d="M6 2.6h7.2L18 7.4v13.2a1.4 1.4 0 0 1-1.4 1.4H6a1.4 1.4 0 0 1-1.4-1.4V4A1.4 1.4 0 0 1 6 2.6z" fill={`url(#ic-doc-${label})`} stroke="#c9ab72" strokeWidth="0.7" />
      <path d="M13.2 2.6v4.8H18z" fill="#d9c08f" />
      <path d="M7.4 10.6h6.4M7.4 12.8h6.4" stroke="#a68d54" strokeWidth="0.9" strokeLinecap="round" />
      <rect x="5.8" y="15.6" width="12.4" height="4.6" rx="1" fill={band} />
      <rect x="5.8" y="15.6" width="12.4" height="1.5" rx="0.75" fill="#ffffff" opacity="0.25" />
      <rect x="5.8" y="18.7" width="12.4" height="1.5" rx="0.75" fill={bandDark} opacity="0.55" />
      <text x="12" y="19.2" textAnchor="middle" fontSize="3.9" fontWeight="800" fill="#ffffff" fontFamily="Arial, sans-serif" letterSpacing="0.4">
        {label}
      </text>
    </>
  );
}

export const PdfFile = icon(brandedDoc("#c93a2e", "#7e1f16", "PDF"));

export const DocxFile = icon(brandedDoc("#33629e", "#1d3a5f", "DOCX"));

/* ------------------------------------------------------------------ */
/* Eraser and pen-over-page (studio AI actions)                        */
/* ------------------------------------------------------------------ */

export const Eraser = icon(
  <>
    <defs>
      <linearGradient id="ic-eraser" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0a3ba" />
        <stop offset="1" stopColor="#cf5279" />
      </linearGradient>
    </defs>
    <g transform="rotate(-24 12 12)">
      <path d="M4.4 9.2a2 2 0 0 1 2-2h9.8a2 2 0 0 1 2 2v5.4a2 2 0 0 1-2 2H9.8l-5.4-5z" fill="url(#ic-eraser)" />
      <path d="M12.6 7.2h3.6a2 2 0 0 1 2 2v5.4a2 2 0 0 1-2 2h-3.6z" fill="#fdf6e3" />
      <path d="M12.6 7.2h1.6v9.4h-1.6z" fill="#33629e" />
      <path d="M4.9 16.9l4.9-.3" stroke="#b34a68" strokeWidth="0.9" strokeLinecap="round" />
    </g>
    <path d="M3.4 20.6h13.4" stroke="#8fa1b5" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="0.5 3" />
  </>,
);

export const PenOverPage = icon(
  <>
    <path d="M5.4 2.8h8.6l4 4v13.4a1.6 1.6 0 0 1-1.6 1.6H5.4a1.6 1.6 0 0 1-1.6-1.6V4.4a1.6 1.6 0 0 1 1.6-1.6z" fill="#dbe7f3" stroke="#7d97b5" strokeWidth="0.9" transform="translate(-0.8 -0.4)" />
    <path d="M7 8.4h6.4M7 11.4h6.4M7 14.4h4" stroke="#7d97b5" strokeWidth="1.1" strokeLinecap="round" transform="translate(-0.8 -0.4)" />
    <g transform="translate(5.6 4.6) scale(0.82)">
      <g transform="rotate(-45 12 12)">
        <rect x="9.7" y="1.6" width="4.6" height="11.6" rx="2.1" fill="#16283f" />
        <rect x="9.7" y="11.2" width="4.6" height="1.6" fill="#c9992e" />
        <path d="M9.7 13.4h4.6l-0.8 4.3L12 21.4l-1.5-3.7z" fill="#d9a83e" />
        <circle cx="12" cy="15" r="0.7" fill="#7a5510" />
      </g>
    </g>
  </>,
);
