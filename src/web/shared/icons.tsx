/** Small drawings. All of them take the colour of the text around them. */
type Props = { className?: string };
const svg = (viewBox: string, body: React.ReactNode, className = 'icon') => (
  <svg className={className} viewBox={viewBox} aria-hidden="true" focusable="false">
    {body}
  </svg>
);

/** An e-rickshaw from the side: canopy on posts, open sides, one wheel under the nose. */
export const Rickshaw = ({ className }: Props) =>
  svg('0 0 40 28', (
    <>
      <path d="M2.500 4.500H26c3.500 0 5 1.200 6.200 4.200L35 16M4.500 5v14M18.500 5v14" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round" />
      <path d="M6.500 11.500h9a1 1 0 0 1 1 1V18h14.500l1-3.500h3.500c1.700 0 2.500 1 2.500 2.500v5H4.500v-10z" fill="currentColor" />
      <circle cx="10.500" cy="22.500" r="4" fill="currentColor" />
      <circle cx="33" cy="22.500" r="4" fill="currentColor" />
    </>
  ), className);

export const Tick = ({ className }: Props) =>
  svg('0 0 16 16', <path d="M3 8.500l3.300 3.500L13 4.500" fill="none" stroke="currentColor" strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" />, className);

export const Speaker = ({ className }: Props) =>
  svg('0 0 20 20', (
    <>
      <path d="M3 7.500h3l4-3.500v12l-4-3.500H3z" fill="currentColor" />
      <path d="M12.800 7a4.300 4.300 0 0 1 0 6M15.200 4.800a7.400 7.400 0 0 1 0 10.400" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" />
    </>
  ), className);

export const Mic = ({ className }: Props) =>
  svg('0 0 20 20', (
    <>
      <rect x="7.500" y="2" width="5" height="10" rx="2.500" fill="currentColor" />
      <path d="M4.500 9.500a5.500 5.500 0 0 0 11 0M10 15v3" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" />
    </>
  ), className);

export const Wrench = ({ className }: Props) =>
  svg('0 0 20 20', <path fill="currentColor" d="M17.300 5.200 14.500 8 12 5.500l2.800-2.800a4.600 4.600 0 0 0-6 5.900l-6 6a1.900 1.900 0 0 0 2.700 2.700l6-6a4.600 4.600 0 0 0 5.800-6.100Z" />, className);

export const Play = ({ className }: Props) => svg('0 0 16 16', <path d="M4 2.500v11l9-5.500z" fill="currentColor" />, className);
export const Pause = ({ className }: Props) => svg('0 0 16 16', <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" />, className);
