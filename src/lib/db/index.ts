import { DemoRepo } from './demoRepo'
import type { Repo } from './repo'
import { SupabaseRepo } from './supabaseRepo'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** لو متغيرات Supabase موجودة → الإنتاج. لو مش موجودة → النسخة التجريبية. */
export const repo: Repo = url && key ? new SupabaseRepo(url, key) : new DemoRepo()
