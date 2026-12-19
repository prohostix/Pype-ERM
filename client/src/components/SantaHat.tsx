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
