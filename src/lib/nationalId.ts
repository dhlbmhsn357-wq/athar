/** السن من الرقم القومي: الرقم الأول = القرن (2 = 19xx، 3 = 20xx) وبعده سنة/شهر/يوم الميلاد */
export function birthFromNationalId(nid: string | null | undefined): Date | null {
  const m = /^([23])(\d{2})(\d{2})(\d{2})\d{7}$/.exec(nid ?? '')
  if (!m) return null
  const y = (m[1] === '2' ? 1900 : 2000) + Number(m[2])
  const mo = Number(m[3]), d = Number(m[4])
  const date = new Date(y, mo - 1, d)
  const valid = date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
  return valid && date <= new Date() ? date : null
}

export function ageFromNationalId(nid: string | null | undefined, now = new Date()): number | null {
  const b = birthFromNationalId(nid)
  if (!b) return null
  let age = now.getFullYear() - b.getFullYear()
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age--
  return age
}
