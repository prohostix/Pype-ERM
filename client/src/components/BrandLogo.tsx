// The pype erm logo: mark and name, used on the public and sign-in pages.
// Everything is sized in em, so set the size with a text-[..px] class.
export function BrandLogo({ dark, className = '' }: { dark?: boolean; className?: string }) {
  return (
    <span role="img" aria-label="PYPE ERM" className={`inline-flex items-center gap-[0.32em] whitespace-nowrap select-none leading-none ${className}`}>
      {/* The image has wide empty padding around the mark; this box crops it away */}
      <span className="relative block h-[1.45em] aspect-[540/482] overflow-hidden shrink-0">
        <img src="/erm-logo-green.png" alt="" className="absolute max-w-none w-[189.6%] left-[-48.1%] top-[-49.4%]" />
      </span>
      <span className={`brand-wordmark font-bold text-[1.06em] tracking-[-0.01em] ${dark ? 'text-white' : 'text-[#0b1d14]'}`}>
        pype <span className={dark ? 'text-[#8ae47e]' : 'text-[#43a836]'}>erm</span>
      </span>
    </span>
  );
}
