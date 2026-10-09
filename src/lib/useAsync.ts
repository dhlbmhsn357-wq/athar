import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from './store'

/** تحميل بيانات بسيط: data + loading + error + reload */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)

  const run = useCallback(async () => {
    const n = ++seq.current
    setLoading(true)
    try {
      const d = await fn()
      if (n === seq.current) { setData(d); setError(null) }
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (n === seq.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => { run() }, [run])
  return { data, loading, error, reload: run }
}

/** تنفيذ عملية مع رسالة نجاح/خطأ */
export function useAction() {
  const notify = useApp((s) => s.notify)
  const [busy, setBusy] = useState(false)
  const act = useCallback(async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true)
    try {
      await fn()
      if (okText) notify(okText)
      return true
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'bad')
      return false
    } finally {
      setBusy(false)
    }
  }, [notify])
  return { busy, act }
}
