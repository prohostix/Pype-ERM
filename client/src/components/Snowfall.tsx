import { useMemo } from 'react';

// One six-armed crystal: main arms, two side branches on each arm, and a small hexagon in the middle.
const ARM = 'M0 0 V-22 M0 -9 L-6 -15 M0 -9 L6 -15 M0 -16 L-4.5 -20.5 M0 -16 L4.5 -20.5';
const CRYSTALS = [
  // classic dendrite
  <g key="a">{[0, 60, 120, 180, 240, 300].map((r) => <path key={r} d={ARM} transform={`rotate(${r})`} />)}<circle r="2.6" /></g>,
  // plate with notched tips
  <g key="b">{[0, 60, 120, 180, 240, 300].map((r) => <path key={r} d="M0 0 V-22 M-4 -19 L0 -22 L4 -19 M0 -12 L-5 -17 M0 -12 L5 -17" transform={`rotate(${r})`} />)}<path d="M0 -7 L6 -3.5 V3.5 L0 7 L-6 3.5 V-3.5 Z" /></g>,
  // star with long branches
  <g key="c">{[0, 60, 120, 180, 240, 300].map((r) => <path key={r} d="M0 0 V-22 M0 -6 L-4 -11 M0 -6 L4 -11 M0 -13 L-7 -19 M0 -13 L7 -19" transform={`rotate(${r})`} />)}</g>,
];

// Realistic crystals drifting down over a page. Fixed, click-through, and off for reduced motion.
export function Snowfall({ count = 36 }: { count?: number }) {
  const flakes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const near = Math.random() < 0.25; // a few big, soft, fast flakes in front
        const size = near ? 8 + Math.random() * 4 : 4 + Math.random() * 5;
        return {
          id: i,
          crystal: i % CRYSTALS.length,
          left: Math.random() * 100,
          size,
          fall: (near ? 8 : 13) + Math.random() * 12,
          sway: 3 + Math.random() * 3,
          spin: 8 + Math.random() * 14,
          delay: -Math.random() * 25,
          drift: (Math.random() - 0.5) * 120,
          amp: 14 + Math.random() * 26,
          opacity: near ? 0.5 : 0.65 + Math.random() * 0.3,
          blur: near ? 1.2 : 0,
          dir: Math.random() < 0.5 ? 1 : -1,
        };
      }),
    [count],
  );

  return (
    <div aria-hidden="true" className="snowfall pointer-events-none fixed inset-0 z-[60] overflow-hidden select-none">
      {flakes.map((f) => (
        <span
          key={f.id}
          className="snowflake"
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            animationDuration: `${f.fall}s`,
            animationDelay: `${f.delay}s`,
            ['--drift' as string]: `${f.drift}px`,
          }}
        >
          <span className="snowflake-sway" style={{ animationDuration: `${f.sway}s`, animationDelay: `${f.delay}s`, ['--amp' as string]: `${f.amp}px` }}>
            <svg
              viewBox="-24 -24 48 48"
              className="snowflake-spin"
              style={{ animationDuration: `${f.spin}s`, animationDirection: f.dir > 0 ? 'normal' : 'reverse', filter: f.blur ? `blur(${f.blur}px)` : undefined }}
              fill="none"
              stroke="#e9f4ff"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {CRYSTALS[f.crystal]}
            </svg>
          </span>
        </span>
      ))}
    </div>
  );
}

// A Santa hat that sits on top of a logo: shaded red cloth, a fluffy white brim and a pom-pom.
// Put it inside a relatively positioned box.
export function SantaHat({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 80 64" className={`absolute pointer-events-none overflow-visible ${className}`}>
      <defs>
        <linearGradient id="hat-cloth" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f0434f" />
          <stop offset=".55" stopColor="#d41f30" />
          <stop offset="1" stopColor="#8e1220" />
        </linearGradient>
        <radialGradient id="hat-fur" cx=".5" cy=".35" r=".8">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#dfe6ee" />
        </radialGradient>
        <filter id="hat-shadow" x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.4" floodColor="#000" floodOpacity=".28" />
        </filter>
      </defs>
      <g filter="url(#hat-shadow)">
        {/* cloth, bending over to the right */}
        <path d="M10 48 C12 24 28 8 48 8 C60 8 70 16 72 30 C73 36 70 40 66 40 C63 32 58 28 52 28 C44 28 42 38 46 48 Z" fill="url(#hat-cloth)" />
        {/* folds and highlight */}
        <path d="M20 46 C21 32 28 20 40 14" fill="none" stroke="#ff8a92" strokeWidth="2.2" strokeLinecap="round" opacity=".55" />
        <path d="M34 46 C33 38 35 30 40 25" fill="none" stroke="#7a0f1c" strokeWidth="1.6" strokeLinecap="round" opacity=".45" />
        {/* fluffy brim */}
        <path d="M4 50 C4 41 12 38 18 41 C22 36 30 36 34 41 C39 37 47 37 51 41 C57 38 64 41 64 49 C64 57 57 60 52 57 C47 61 39 61 34 57 C29 61 21 61 17 57 C10 60 4 57 4 50 Z" fill="url(#hat-fur)" />
        <path d="M14 53 C22 56 30 56 36 54 M40 54 C46 56 52 56 58 53" fill="none" stroke="#c4cfdb" strokeWidth="1.2" strokeLinecap="round" opacity=".8" />
        {/* pom-pom */}
        <g>
          <circle cx="68" cy="38" r="8.5" fill="url(#hat-fur)" />
          <circle cx="63.5" cy="34.5" r="3.4" fill="#fff" />
          <circle cx="72" cy="42" r="3" fill="#d3dce6" opacity=".8" />
        </g>
      </g>
    </svg>
  );
}
