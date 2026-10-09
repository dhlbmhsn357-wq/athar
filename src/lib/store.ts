import { create } from 'zustand'
import { repo } from './db'
import type { AppUser, Area, Category, Settings } from './types'

interface AppState {
  ready: boolean
  user: AppUser | null
  areas: Area[]
  categories: Category[]
  users: AppUser[]
  settings: Settings | null
  toast: { text: string; kind: 'ok' | 'bad' } | null
  boot: () => Promise<void>
  setUser: (u: AppUser | null) => Promise<void>
  refreshRefs: () => Promise<void>
  notify: (text: string, kind?: 'ok' | 'bad') => void
}

let toastTimer: ReturnType<typeof setTimeout> | undefined

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  user: null,
  areas: [],
  categories: [],
  users: [],
  settings: null,
  toast: null,
  boot: async () => {
    const user = await repo.currentUser()
    set({ user })
    if (user) await get().refreshRefs()
    set({ ready: true })
  },
  setUser: async (user) => {
    set({ user })
    if (user) await get().refreshRefs()
  },
  refreshRefs: async () => {
    const [areas, categories, users, settings] = await Promise.all([
      repo.listAreas(), repo.listCategories(), repo.listUsers(), repo.getSettings(),
    ])
    set({ areas, categories, users, settings })
  },
  notify: (text, kind = 'ok') => {
    clearTimeout(toastTimer)
    set({ toast: { text, kind } })
    toastTimer = setTimeout(() => set({ toast: null }), 3200)
  },
}))

export const userName = (id: string | null | undefined) =>
  (id && useApp.getState().users.find((u) => u.id === id)?.full_name) || '—'
export const areaName = (id: string | null | undefined) =>
  (id && useApp.getState().areas.find((a) => a.id === id)?.name) || '—'
