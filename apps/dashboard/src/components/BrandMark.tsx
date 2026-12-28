export default function BrandMark({ size = 38 }: { size?: number }) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="18" fill="#0f8a65" />
      <path
        d="M15 42c7-15 13-21 22-22 5-.5 9 1 12 4-7 0-12 2-17 7-4 4-7 8-9 15-3 0-6-1-8-4Z"
        fill="#c7f36b"
      />
      <path
        d="M20 47c8-4 15-5 26-3"
        fill="none"
        stroke="#ffffff"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}
