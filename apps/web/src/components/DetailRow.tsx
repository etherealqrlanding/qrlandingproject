export default function DetailRow({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs md:text-[13px]">
      <span className="text-cream/40 md:text-cream/60 shrink-0">{label}</span>
      <span className="text-cream/80 md:text-cream text-right">{children}</span>
    </div>
  );
}
