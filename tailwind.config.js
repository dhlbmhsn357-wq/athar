/** @type {import('tailwindcss').Config} */
// هوية "أثر": زمردي عميق للهوية، ذهبي للأهم بس، وخلفية محايدة مايلة للأخضر.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F4F6F5',
        mist: '#F0F5F3',
        ink: { DEFAULT: '#13221D', soft: '#5B6B65', faint: '#8E9C96' },
        line: { DEFAULT: '#E3E9E6', strong: '#CFD8D4' },
        brand: { DEFAULT: '#0E5C4C', dark: '#0A4639', deep: '#082F27', tint: '#E6F1EE' },
        gold: { DEFAULT: '#B48A3C', tint: '#F6EEDD', ink: '#7A5A1E', soft: '#D9BE86' },
        ok: { DEFAULT: '#1E7A55', tint: '#E3F2EB' },
        bad: { DEFAULT: '#B2432E', tint: '#F8E6E2' },
      },
      fontFamily: {
        sans: ['"Readex Pro"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { sm: '8px', DEFAULT: '12px', md: '14px', lg: '18px', xl: '22px' },
      boxShadow: {
        card: '0 1px 2px rgba(19,34,29,.04), 0 14px 34px -22px rgba(19,34,29,.22)',
        lift: '0 2px 4px rgba(19,34,29,.05), 0 24px 48px -24px rgba(19,34,29,.32)',
        btn: 'inset 0 1px 0 rgba(255,255,255,.14), 0 1px 2px rgba(8,47,39,.35)',
      },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(10px) scale(.985)' }, to: { opacity: '1', transform: 'none' } },
        sheet: { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
        shimmer: { '100%': { transform: 'translateX(-100%)' } },
      },
      animation: {
        rise: 'rise .22s cubic-bezier(.2,.8,.2,1)',
        sheet: 'sheet .28s cubic-bezier(.2,.8,.2,1)',
        fade: 'fade .2s ease-out',
      },
    },
  },
  plugins: [],
}
