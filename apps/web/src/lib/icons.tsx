/** Small inline-SVG icon set for the admin app — no extra dependency, one file, stroke-based so it
 * inherits `color` from CSS. Add a name here and a matching `<path>`/`<g>` below when a new one is needed. */
export type IconName =
  | 'dashboard'
  | 'suppliers'
  | 'items'
  | 'customers'
  | 'cashbook'
  | 'returns'
  | 'logout'
  | 'trending-up'
  | 'percent'
  | 'receipt'
  | 'clock'
  | 'download'
  | 'settings'
  | 'reports'
  | 'orders'
  | 'activity'
  | 'logo'
  | 'snack'
  | 'drink'
  | 'dairy'
  | 'grocery'
  | 'bakery'
  | 'produce'
  | 'personalCare'
  | 'household'
  | 'spice'
  | 'egg'
  | 'generic';

const paths: Record<IconName, React.ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  suppliers: (
    <>
      <path d="M3 7h11v9H3z" />
      <path d="M14 10h4l3 3v3h-7z" />
      <circle cx="7.5" cy="18.5" r="1.8" />
      <circle cx="17.5" cy="18.5" r="1.8" />
    </>
  ),
  items: (
    <>
      <path d="M21 8l-9-5-9 5 9 5 9-5z" />
      <path d="M3 8v8l9 5 9-5V8" />
      <path d="M12 13v8" />
    </>
  ),
  customers: (
    <>
      <circle cx="9" cy="8" r="3.3" />
      <path d="M2.5 20c0-3.6 2.9-6.2 6.5-6.2S15.5 16.4 15.5 20" />
      <circle cx="17.5" cy="8.5" r="2.6" />
      <path d="M17 13.4c2.7.3 4.5 2.5 4.5 5.6" />
    </>
  ),
  cashbook: (
    <>
      <rect x="2.5" y="6" width="19" height="13" rx="2" />
      <path d="M2.5 10h19" />
      <circle cx="7" cy="14.5" r="1.4" />
    </>
  ),
  returns: (
    <>
      <path d="M3 11a9 9 0 1 1 2.6 6.3" />
      <path d="M3 5v6h6" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  'trending-up': (
    <>
      <path d="M3 17l6-6 4 4 8-8" />
      <path d="M15 7h6v6" />
    </>
  ),
  percent: (
    <>
      <line x1="19" y1="5" x2="5" y2="19" />
      <circle cx="6.5" cy="6.5" r="2.3" />
      <circle cx="17.5" cy="17.5" r="2.3" />
    </>
  ),
  receipt: (
    <>
      <path d="M5 3h14v18l-2.5-1.5L14 21l-2.5-1.5L9 21l-2.5-1.5L4 21V3z" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12" />
      <path d="M7 10l5 5 5-5" />
      <path d="M4 19h16" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 13a7.6 7.6 0 0 0 0-2l2-1.5-2-3.5-2.3.7a7.5 7.5 0 0 0-1.7-1l-.3-2.4h-4l-.3 2.4a7.5 7.5 0 0 0-1.7 1l-2.3-.7-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2 1.5 2 3.5 2.3-.7a7.5 7.5 0 0 0 1.7 1l.3 2.4h4l.3-2.4a7.5 7.5 0 0 0 1.7-1l2.3.7 2-3.5z" />
    </>
  ),
  activity: (
    <>
      <path d="M3 12h4l2 8 6-16 2 8h4" />
    </>
  ),
  orders: (
    <>
      <path d="M8 8V6a4 4 0 0 1 8 0v2" />
      <path d="M5 8h14l-1.2 12.1a1.5 1.5 0 0 1-1.5 1.4H7.7a1.5 1.5 0 0 1-1.5-1.4z" />
    </>
  ),
  reports: (
    <>
      <path d="M4 20V10" />
      <path d="M11 20V4" />
      <path d="M18 20v-7" />
      <path d="M3 20h18" />
    </>
  ),
  logo: (
    <>
      <path d="M4 10l8-6 8 6" />
      <path d="M6 9v9a1 1 0 0 0 1 1h3v-5h4v5h3a1 1 0 0 0 1-1V9" />
    </>
  ),
  snack: (
    <>
      <path d="M4 10l9-7 7 9-9 7z" />
      <path d="M9 13l2 2" />
      <path d="M12 10l2 2" />
    </>
  ),
  drink: (
    <>
      <path d="M8 2h8l-1 4H9z" />
      <path d="M8 6l1.2 14a1.5 1.5 0 0 0 1.5 1.4h2.6a1.5 1.5 0 0 0 1.5-1.4L16 6" />
      <path d="M9.3 13h5.4" />
    </>
  ),
  dairy: (
    <>
      <path d="M9 2h6v4l2 3v12a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9l2-3z" />
      <path d="M7 12h10" />
    </>
  ),
  grocery: (
    <>
      <path d="M4 9h16l-1.5 10.5a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M8 9a4 4 0 0 1 8 0" />
    </>
  ),
  bakery: (
    <>
      <path d="M4 12a8 5 0 0 1 16 0z" />
      <path d="M4 12h16l-1.2 6.5A2 2 0 0 1 17 20H7a2 2 0 0 1-2-1.5z" />
    </>
  ),
  produce: (
    <>
      <circle cx="9" cy="14" r="5.5" />
      <circle cx="16.5" cy="15.5" r="3.8" />
      <path d="M9 8.5c0-2.5 1.5-4 3-5" />
    </>
  ),
  personalCare: (
    <>
      <path d="M9 2h4l1 3h-6z" />
      <path d="M8 5h6l1 3-1.5 1.5V21a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1V9.5L7 8z" />
    </>
  ),
  household: (
    <>
      <path d="M12 3c3 3.5 5 6.5 5 9.5a5 5 0 0 1-10 0C7 9.5 9 6.5 12 3z" />
      <path d="M9.5 13.5a2.5 2.5 0 0 0 2.5 2.5" />
    </>
  ),
  spice: (
    <>
      <path d="M6 8h12l-1.3 10.5a2 2 0 0 1-2 1.5H9.3a2 2 0 0 1-2-1.5z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      <path d="M9 12h6M9.5 15h5" />
    </>
  ),
  egg: (
    <>
      <path d="M12 2c3.5 4.5 6 9 6 12.5a6 6 0 0 1-12 0C6 11 8.5 6.5 12 2z" />
    </>
  ),
  generic: (
    <>
      <path d="M21 8l-9-5-9 5 9 5 9-5z" />
      <path d="M3 8v8l9 5 9-5V8" />
    </>
  ),
};

export function Icon({ name, size = 18, strokeWidth = 1.9 }: { name: IconName; size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
