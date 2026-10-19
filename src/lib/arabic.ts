/**
 * تطبيع النص العربي للبحث.
 *
 * المشكلة: Postgres (وجافاسكريبت) بيشوفوا «أحمد» و«احمد» نصّين مختلفين تمامًا،
 * والناس بتكتب من غير همزات. من غير التطبيع ده، البحث بيفوّت أكتر من نص الأسماء.
 *
 * نفس المنطق موجود في SQL باسم ar_norm() — وفيه اختبار بيقارن الاتنين على كل
 * الحالات (tests/db-search.test.mjs)، فأي تعديل هنا لازم يتعمل هناك.
 */

/** التشكيل والتطويل: ـً ـٌ ـٍ ـَ ـُ ـِ ـّ ـْ ـٰ و"ـ" */
const MARKS = /[ً-ْٰـ]/g

export function arNorm(text: string): string {
  return (text ?? '')
    .replace(MARKS, '')
    .replace(/[أإآٱ]/g, 'ا') // أ إ آ ٱ ← ا
    .replace(/ى/g, 'ي')                     // ى ← ي
    .replace(/ئ/g, 'ي')                     // ئ ← ي
    .replace(/ؤ/g, 'و')                     // ؤ ← و
    .replace(/ء/g, '')                           // ء ← تتشال
    .replace(/ة/g, 'ه')                     // ة ← ه
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * الأرقام العربي (٠١٢٣) والفارسي (۰۱۲۳) ← إنجليزي، والفاصلة العشرية «٫» ← «.».
 * كيبورد التليفون العربي بيكتب «٢٧٧٠٩» — من غير التحويل ده البحث بالرقم القومي
 * أو التليفون كان بيرمي الأرقام خالص، وخانة المبلغ كانت بتبقى صفر.
 */
export function toLatinDigits(text: string): string {
  return (text ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
}

/** الأرقام بس (بعد التحويل) — للخانات اللي بتاخد عدد صحيح */
export const digitsOnly = (text: string) => toLatinDigits(text).replace(/\D/g, '')

/** رقم بكسور (بعد التحويل) — لخانات المبالغ */
export const decimalOnly = (text: string) => toLatinDigits(text).replace(/[^\d.]/g, '')
