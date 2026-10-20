/**
 * ضغط الصور قبل الرفع.
 *
 * صورة من كاميرا الموبايل بتبقى ٣–٦ ميجا. مساحة التخزين في الخطة
 * المجانية ١ جيجا، يعني ~٢٠٠ صورة وتخلص. بعد الضغط الصورة بتبقى
 * ~٥٠ كيلو — يعني الألف صورة بتاخد ٥٠ ميجا بس، والبطاقة لسه
 * مقروءة تمامًا (الضلع الأطول ١٦٠٠ بكسل).
 *
 * صور واتساب جاية متصغّرة أصلًا (١٠٠–٣٠٠ كيلو JPEG)، وكانت بتعدّي من غير
 * تحويل لأن الحد كان ٢٠٠ كيلو. اتقاس على صورة بطاقة حقيقية: ١٤٧ كيلو من
 * واتساب ← ٥٣ كيلو WebP بنفس الوضوح بالعين — فالحد نزل والجودة زي ما هي.
 *
 * الملفات اللي مش صور (PDF مثلًا) بتعدّي زي ما هي.
 */
export interface CompressResult {
  file: File
  /** الحجم الأصلي قبل الضغط */
  before: number
  after: number
}

const MAX_SIDE = 1600
const QUALITY = 0.72
/** تحت ده الصورة صغيرة أصلًا ومفيش مكسب يستاهل */
const SKIP_UNDER = 40 * 1024
/** الصيغة الجديدة لازم توفّر ١٠٪ على الأقل، وإلا الأصل أحسن (مفيش فقد جودة على الفاضي) */
const MIN_SAVING = 0.9

export async function compressImage(file: File): Promise<CompressResult> {
  const before = file.size
  if (!file.type.startsWith('image/') || file.size <= SKIP_UNDER) {
    return { file, before, after: before }
  }

  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * scale)
    const h = Math.round(bitmap.height * scale)

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return { file, before, after: before }
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close?.()

    // webp أصغر من jpeg بفرق واضح، ومدعومة في كل المتصفحات الحديثة
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', QUALITY)
    })
    if (!blob || blob.size > before * MIN_SAVING) return { file, before, after: before }

    const name = file.name.replace(/\.[^.]+$/, '') + '.webp'
    return {
      file: new File([blob], name, { type: 'image/webp', lastModified: Date.now() }),
      before,
      after: blob.size,
    }
  } catch {
    // لو المتصفح مابيدعمش حاجة من دي، بنرفع الأصل زي ما هو
    return { file, before, after: before }
  }
}

/** ٢٤٥٧٦٠ → «٢٤٠ كيلو» */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toLocaleString('ar-EG', { maximumFractionDigits: 1 })} ميجا`
  if (bytes >= 1024) return `${Math.round(bytes / 1024).toLocaleString('ar-EG')} كيلو`
  return `${bytes.toLocaleString('ar-EG')} بايت`
}
