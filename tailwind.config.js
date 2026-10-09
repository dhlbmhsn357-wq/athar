/** @type {import('tailwindcss').Config} */
// ============================================================
// هوية "أثر" — نظام إداري مؤسسي، مش قالب جمعية.
//
// كحلي عميق للهوية والقائمة، أزرق ملكي للتفاعل، ذهبي باعتدال شديد
// للتمييز بس. مفيش أخضر كلون أساسي ولا ثانوي — الأخضر الوحيد الموجود
// دلالي بحت (نجاح/معتمد) زي ما أي نظام بيانات بيعمل.
//
// كل الألوان هنا. أي لون في الكود لازم يجي من التوكنات دي.
// ============================================================
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // الأسطح
        paper: '#F7F8FC',   // Soft Ivory — خلفية الصفحات
        mist: '#EEF2FA',    // تظليل خفيف عند المرور

        // النصوص
        ink: {
          DEFAULT: '#14243E', // Deep Navy — العناوين والنص الأساسي
          soft: '#65748B',    // Slate — النص الثانوي
          faint: '#95A2B6',   // تلميحات وبيانات مساعدة
        },

        // الحدود والفواصل
        line: { DEFAULT: '#E5EAF3', strong: '#CBD6E8' },

        // الهوية والتفاعل
        brand: {
          DEFAULT: '#365BCB', // Royal Blue — الأزرار والعناصر التفاعلية
          dark: '#2A49A8',    // عند المرور والضغط
          deep: '#14243E',    // Deep Navy — القائمة الجانبية ولوحات الهوية
          tint: '#E9EEFB',    // خلفية خفيفة للعنصر النشط
        },

        // الذهبي: لمسات فاخرة بس — مش لون بيانات
        gold: {
          DEFAULT: '#C69B58', // Muted Gold
          tint: '#F9F2E6',
          ink: '#87642E',     // نص على خلفية ذهبية فاتحة (تباين AA)
          soft: '#E3C894',    // لمسة على الكحلي الغامق
        },

        // دلالية
        ok: { DEFAULT: '#0F7B5F', tint: '#E4F3EE' },
        bad: { DEFAULT: '#B3382C', tint: '#FBEAE7' },
      },

      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
      },

      borderRadius: { sm: '8px', DEFAULT: '12px', md: '14px', lg: '18px', xl: '22px' },

      // ظلال على أساس الكحلي، خفيفة ومش دراماتيكية
      boxShadow: {
        card: '0 1px 2px rgba(20,36,62,.05), 0 14px 34px -22px rgba(20,36,62,.20)',
        lift: '0 2px 4px rgba(20,36,62,.06), 0 24px 48px -24px rgba(20,36,62,.30)',
        btn: 'inset 0 1px 0 rgba(255,255,255,.16), 0 1px 2px rgba(20,36,62,.28)',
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
