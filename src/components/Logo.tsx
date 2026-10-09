/**
 * شعار "أثر": علامة هندسية مؤسسية — مربع كحلي بزوايا ناعمة، وبداخله
 * أثر صاعد (ثلاث درجات) بلمسة ذهبية واحدة. مقصود إنه يبان كنظام إدارة
 * مش كشعار جمعية تقليدي.
 */
export function Mark({ size = 30, light }: { size?: number; light?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <rect width="40" height="40" rx="11" fill={light ? 'rgba(255,255,255,.10)' : '#14243E'} />
      {/* الدرجات الصاعدة = الأثر المتراكم */}
      <rect x="10" y="24" width="5" height="7" rx="1.5" fill="#FFFFFF" fillOpacity=".55" />
      <rect x="17.5" y="18" width="5" height="13" rx="1.5" fill="#FFFFFF" fillOpacity=".75" />
      <rect x="25" y="11" width="5" height="20" rx="1.5" fill="#C69B58" />
    </svg>
  )
}

export default function Logo({ light, size = 26, sub }: { light?: boolean; size?: number; sub?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Mark size={size * 1.3} light={light} />
      <span className="leading-none">
        <span className={`block font-semibold tracking-tight ${light ? 'text-white' : 'text-ink'}`} style={{ fontSize: size }}>أثر</span>
        {sub && <span className={`mt-1 block text-[11px] ${light ? 'text-white/55' : 'text-ink-faint'}`}>إدارة العمل الخيري</span>}
      </span>
    </span>
  )
}
