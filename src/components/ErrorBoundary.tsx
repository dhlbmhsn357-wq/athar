import { AlertTriangle } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './ui'

/**
 * [Q2] أي خطأ في أي شاشة كان بيسيب شاشة بيضاء فاضية.
 * الباحث في الشارع محتاج يعرف إن فيه مشكلة وإن فيه زرار يرجّعه.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) { return { error } }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[athar] خطأ غير متوقع', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4">
        <div className="card w-full max-w-md p-7 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-bad-tint text-bad">
            <AlertTriangle className="h-6 w-6" />
          </span>
          <h1 className="mt-4 text-lg font-semibold">حصلت مشكلة في الشاشة دي</h1>
          <p className="mt-1.5 text-sm text-ink-soft">
            بياناتك محفوظة. جرّب تحدّث الصفحة، ولو المشكلة فضلت كلّم مدير الجمعية.
          </p>
          <pre dir="ltr" className="mt-4 max-h-28 overflow-auto rounded-lg bg-paper p-3 text-right text-[11px] text-ink-faint">
            {error.message}
          </pre>
          <div className="mt-5 flex justify-center gap-2">
            <Button kind="primary" onClick={() => { location.hash = '#/'; location.reload() }}>الرجوع للرئيسية</Button>
            <Button onClick={() => this.setState({ error: null })}>جرّب تاني</Button>
          </div>
        </div>
      </div>
    )
  }
}
