import { Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import Logo from '../components/Logo'
import { Button, Field } from '../components/ui'
import { normalizeUsername, passwordError, usernameError } from '../lib/accounts'
import { repo } from '../lib/db'
import { useApp } from '../lib/store'
import type { AppUser } from '../lib/types'

export default function Login() {
  const setUser = useApp((s) => s.setUser)
  const [mode, setMode] = useState<'loading' | 'setup' | 'login'>('loading')
  const [bootErr, setBootErr] = useState('')

  useEffect(() => {
    repo.needsSetup()
      .then((n) => setMode(n ? 'setup' : 'login'))
      .catch((e) => { setBootErr(e instanceof Error ? e.message : String(e)); setMode('login') })
  }, [])

  return (
    <div className="min-h-screen bg-white lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {/* لوحة الهوية */}
      <aside className="pattern relative overflow-hidden bg-brand-deep px-6 pb-16 pt-[max(2rem,env(safe-area-inset-top))] text-white lg:order-2 lg:flex lg:flex-col lg:justify-between lg:p-14">
        <Logo light size={24} sub />
        <div className="mt-10 max-w-md lg:mt-0">
          <p className="text-[22px] font-light leading-[1.9] text-white/90 lg:text-[30px] lg:leading-[1.8]">
            مَّثَلُ الَّذِينَ يُنفِقُونَ أَمْوَالَهُمْ فِي سَبِيلِ اللَّهِ كَمَثَلِ حَبَّةٍ أَنبَتَتْ سَبْعَ سَنَابِلَ
          </p>
          <p className="mt-3 text-sm text-gold-soft">سورة البقرة · ٢٦١</p>
        </div>
        <div className="hidden text-sm text-white/45 lg:block">كل جنيه نعرف جه منين، وراح لمين، ومين سلّمه.</div>
      </aside>

      {/* النموذج */}
      <main className="relative -mt-8 rounded-t-[28px] bg-white px-6 pb-12 pt-10 lg:order-1 lg:mt-0 lg:flex lg:items-center lg:justify-center lg:rounded-none lg:px-16">
        <div className="mx-auto w-full max-w-[400px]">
          {mode === 'loading' && <div className="space-y-4"><div className="skeleton h-8 w-2/3" /><div className="skeleton h-11" /><div className="skeleton h-11" /></div>}
          {mode === 'setup' && <SetupForm onDone={setUser} />}
          {mode === 'login' && <LoginForm onDone={setUser} />}
          {bootErr && (
            <p className="mt-4 rounded-lg bg-bad-tint px-4 py-3 text-sm text-bad">
              مقدرناش نوصل لقاعدة البيانات: {bootErr}. اتأكد إنك شغّلت ملف setup.sql في Supabase.
            </p>
          )}
        </div>
      </main>
    </div>
  )
}

function PasswordInput({ id, value, onChange, autoComplete }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <input id={id} className="field pl-11" type={show ? 'text' : 'password'} dir="ltr" autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" onClick={() => setShow(!show)} className="absolute left-1.5 top-1/2 -translate-y-1/2 rounded-full p-2 text-ink-faint hover:text-ink" aria-label={show ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}>
        {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
      </button>
    </div>
  )
}

function LoginForm({ onDone }: { onDone: (u: AppUser) => Promise<void> }) {
  const [username, setUsername] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !pw) { setErr('اكتب اسم المستخدم وكلمة السر'); return }
    setBusy(true); setErr('')
    try { await onDone(await repo.signIn(username, pw)) } catch (x) { setErr(x instanceof Error ? x.message : String(x)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} noValidate>
      <h1 className="text-[28px] font-semibold">أهلًا بيك</h1>
      <p className="mt-1.5 text-ink-soft">سجّل دخولك باسم المستخدم اللي اداهولك مدير الجمعية.</p>
      <div className="mt-8 space-y-5">
        <Field label="اسم المستخدم">
          <input id="login-username" className="field" dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="كلمة السر"><PasswordInput id="login-password" value={pw} onChange={setPw} autoComplete="current-password" /></Field>
        {err && <p className="rounded-lg bg-bad-tint px-4 py-2.5 text-sm text-bad" role="alert">{err}</p>}
        <Button kind="primary" size="lg" busy={busy} className="w-full">دخول</Button>
      </div>
      <p className="mt-6 text-center text-sm text-ink-faint">نسيت كلمة السر؟ مدير الجمعية يقدر يغيّرها لك من صفحة الأعضاء.</p>
      {repo.mode === 'demo' && (
        <div className="mt-8 rounded-lg border border-gold/25 bg-gold-tint/50 p-4 text-sm text-gold-ink">
          <b>نسخة تجريبية:</b> لو المدير حمّل البيانات التجريبية تقدر تدخل بـ
          <span dir="ltr" className="mx-1 font-medium">abdallah</span>(لجنة) أو
          <span dir="ltr" className="mx-1 font-medium">yousef</span>(باحث) أو
          <span dir="ltr" className="mx-1 font-medium">ibrahim</span>(مشرف) — وكلمة السر <span dir="ltr" className="font-medium">123456</span>.
        </div>
      )}
    </form>
  )
}

function SetupForm({ onDone }: { onDone: (u: AppUser) => Promise<void> }) {
  const [f, setF] = useState({ full_name: '', username: '', password: '', confirm: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const up = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const v = f.full_name.trim().length < 3 ? 'اكتب اسمك' : usernameError(f.username) ?? passwordError(f.password)
      ?? (f.password !== f.confirm ? 'كلمتين السر مش زي بعض' : null)
    if (v) { setErr(v); return }
    setBusy(true); setErr('')
    try { await onDone(await repo.registerAdmin(f)) } catch (x) { setErr(x instanceof Error ? x.message : String(x)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} noValidate>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-tint px-3 py-1 text-xs font-medium text-gold-ink"><ShieldCheck className="h-3.5 w-3.5" /> أول تشغيل</span>
      <h1 className="mt-4 text-[28px] font-semibold">إنشاء حساب المدير</h1>
      <p className="mt-1.5 text-ink-soft">الحساب ده هيبقى مدير الجمعية، ومنه تضيف باقي الأعضاء وتحدد أدوارهم. الخطوة دي بتحصل مرة واحدة بس.</p>
      <div className="mt-8 space-y-5">
        <Field label="اسمك"><input id="setup-name" className="field" autoComplete="name" value={f.full_name} onChange={(e) => up({ full_name: e.target.value })} /></Field>
        <Field label="اسم المستخدم" hint="بالإنجليزي، هتدخل بيه كل مرة">
          <input id="setup-username" className="field" dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="admin" value={f.username} onChange={(e) => up({ username: normalizeUsername(e.target.value) })} />
        </Field>
        <Field label="كلمة السر" hint="٦ حروف أو أرقام على الأقل"><PasswordInput id="setup-password" value={f.password} onChange={(v) => up({ password: v })} autoComplete="new-password" /></Field>
        <Field label="تأكيد كلمة السر"><PasswordInput id="setup-confirm" value={f.confirm} onChange={(v) => up({ confirm: v })} autoComplete="new-password" /></Field>
        {err && <p className="rounded-lg bg-bad-tint px-4 py-2.5 text-sm text-bad" role="alert">{err}</p>}
        <Button kind="primary" size="lg" busy={busy} className="w-full">إنشاء الحساب والدخول</Button>
      </div>
    </form>
  )
}
