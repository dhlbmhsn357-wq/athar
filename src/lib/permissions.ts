import type { AppUser, Area, Family, Role } from './types'

/** نفس منطق RLS في قاعدة البيانات، عشان الواجهة تخفي اللي المستخدم مش هيقدر يعمله. */
export const hasRole = (u: AppUser | null, ...rs: Role[]) => !!u && u.roles.some((r) => rs.includes(r.role))

export function areaSubtree(areas: Area[], root: string): Set<string> {
  const out = new Set([root])
  let grew = true
  while (grew) {
    grew = false
    for (const a of areas) if (a.parent_id && out.has(a.parent_id) && !out.has(a.id)) { out.add(a.id); grew = true }
  }
  return out
}

export function supervisedAreas(u: AppUser, areas: Area[]): Set<string> | 'all' {
  const sup = u.roles.filter((r) => r.role === 'supervisor')
  if (sup.some((r) => r.area_id === null)) return 'all'
  const out = new Set<string>()
  for (const r of sup) if (r.area_id) areaSubtree(areas, r.area_id).forEach((x) => out.add(x))
  return out
}

export interface FamilyAccess { assigned: Set<string> }

export function canSeeFamily(u: AppUser, f: Family, areas: Area[], access: FamilyAccess): boolean {
  if (hasRole(u, 'admin', 'committee', 'auditor')) return true
  const sup = supervisedAreas(u, areas)
  if (sup === 'all' || (f.area_id && sup.has(f.area_id))) return true
  return f.created_by === u.id || access.assigned.has(f.id)
}

export function canEditFamily(u: AppUser, f: Family, areas: Area[], access: FamilyAccess): boolean {
  if (hasRole(u, 'admin')) return true
  const sup = supervisedAreas(u, areas)
  if (sup === 'all' || (f.area_id && sup.has(f.area_id))) return true
  return hasRole(u, 'researcher') && canSeeFamily(u, f, areas, access) && (f.status === 'new' || f.status === 'researching')
}

export const can = {
  createFamily: (u: AppUser | null) => hasRole(u, 'admin', 'supervisor', 'researcher'),
  seeSensitive: (u: AppUser | null) => hasRole(u, 'admin', 'committee', 'researcher'),
  vote: (u: AppUser | null) => hasRole(u, 'committee'),
  seeCommittee: (u: AppUser | null) => hasRole(u, 'admin', 'committee', 'auditor', 'supervisor'),
  manageTasks: (u: AppUser | null) => hasRole(u, 'admin', 'supervisor'),
  /** أي عضو في الفريق يقدر يسند مهمة لأي حد — المدير من ضمنهم */
  assignTask: (u: AppUser | null) => !!u?.roles.length,
  manageVolunteers: (u: AppUser | null) => hasRole(u, 'admin', 'supervisor'),
  donors: (u: AppUser | null) => hasRole(u, 'admin', 'donor_officer', 'treasurer', 'auditor'),
  aid: (u: AppUser | null) => hasRole(u, 'admin', 'treasurer', 'distributor', 'auditor', 'committee'),
  store: (u: AppUser | null) => hasRole(u, 'admin', 'treasurer', 'distributor', 'auditor', 'supervisor'),
  import: (u: AppUser | null) => hasRole(u, 'admin', 'supervisor'),
  reports: (u: AppUser | null) => hasRole(u, 'admin', 'supervisor', 'committee', 'auditor', 'treasurer', 'donor_officer'),
  settings: (u: AppUser | null) => hasRole(u, 'admin'),
  /** تنزيل مستندات حالات كتير مرة واحدة — فيها أرقام قومية */
  bulkDocuments: (u: AppUser | null) => hasRole(u, 'admin', 'committee'),
  seeAllFamilies: (u: AppUser | null) => hasRole(u, 'admin', 'committee', 'auditor', 'supervisor', 'researcher'),
}
