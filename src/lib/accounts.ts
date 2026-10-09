/**
 * الدخول باسم مستخدم بدل الإيميل.
 * Supabase محتاج إيميل، فبنحوّل اسم المستخدم لإيميل داخلي ما بيتبعتلوش رسايل.
 */
export const USER_DOMAIN = 'athar.local'

export const normalizeUsername = (u: string) => u.trim().toLowerCase()

export function usernameError(u: string): string | null {
  const v = normalizeUsername(u)
  if (v.length < 3) return 'اسم المستخدم ٣ حروف على الأقل'
  if (v.length > 30) return 'اسم المستخدم طويل — ٣٠ حرف بالكتير'
  if (!/^[a-z0-9._]+$/.test(v)) return 'اسم المستخدم بالإنجليزي: حروف وأرقام ونقطة و _ بس'
  return null
}

export function passwordError(p: string): string | null {
  if (p.length < 6) return 'كلمة السر ٦ حروف أو أرقام على الأقل'
  return null
}

export const usernameToEmail = (u: string) => `${normalizeUsername(u)}@${USER_DOMAIN}`
