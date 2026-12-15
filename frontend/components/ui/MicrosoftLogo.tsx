import { cn } from '@/lib/utils';

interface MicrosoftLogoProps {
  className?: string;
}

/**
 * Microsoft four-square mark. The four fills are Microsoft brand colors
 * (logo asset), not app theme tokens, so they intentionally stay fixed in
 * every theme. Decorative by default: the surrounding control always carries
 * the "Microsoft" text, so the SVG is hidden from assistive tech.
 */
export function MicrosoftLogo({ className }: MicrosoftLogoProps) {
  return (
    <svg
      viewBox="0 0 21 21"
      className={cn('h-4 w-4 shrink-0', className)}
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}
