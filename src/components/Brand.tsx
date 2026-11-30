export function BrandMark({ className = "size-6" }: { className?: string }) {
  return (
    <svg className={`${className} text-primary`} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M8 16h16" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <circle cx="7.5" cy="16" r="5.5" fill="currentColor" />
      <circle cx="24.5" cy="16" r="5.5" fill="currentColor" />
      <circle cx="7.5" cy="16" r="2" fill="hsl(var(--background))" />
      <circle cx="24.5" cy="16" r="2" fill="hsl(var(--background))" />
    </svg>
  );
}

export function BrandLockup({
  className = "",
  markClassName = "size-6",
  textClassName = "text-sm",
}: {
  className?: string;
  markClassName?: string;
  textClassName?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <BrandMark className={markClassName} />
      <span className={`font-semibold tracking-tight text-foreground ${textClassName}`}>Span</span>
    </span>
  );
}
