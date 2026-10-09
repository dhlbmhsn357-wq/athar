/** شعار "أثر": نجمة ثمانية ذهبية فيها حبة — "كمثل حبة أنبتت سبع سنابل" — وجنبها الاسم. */
export function Mark({ size = 30, light }: { size?: number; light?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <rect width="40" height="40" rx="11" fill={light ? 'rgba(255,255,255,.08)' : '#0E5C4C'} />
      <path d="M20 7l4 9 9 4-9 4-4 9-4-9-9-4 9-4z" fill="none" stroke="#D9BE86" strokeWidth="1.6" strokeLinejoin="round" />
      <rect x="11.5" y="11.5" width="17" height="17" rx="1.5" transform="rotate(45 20 20)" fill="none" stroke="#D9BE86" strokeOpacity=".55" strokeWidth="1.2" />
      <circle cx="20" cy="20" r="2.6" fill="#D9BE86" />
    </svg>
  )
}

export default function Logo({ light, size = 26, sub }: { light?: boolean; size?: number; sub?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Mark size={size * 1.3} light={light} />
      <span className="leading-none">
        <span className={`block font-bold ${light ? 'text-white' : 'text-ink'}`} style={{ fontSize: size }}>أثر</span>
        {sub && <span className={`mt-1 block text-[11px] ${light ? 'text-white/55' : 'text-ink-faint'}`}>إدارة العمل الخيري</span>}
      </span>
    </span>
  )
}
