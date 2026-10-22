import type { AttachmentKind } from './chatApi'

/**
 * Client-side attachment helpers (photos + test reports).
 *
 * - Images are downscaled/re-encoded in the browser (canvas → JPEG) so the
 *   base64 payload stays well under the server/Vercel body limits and no
 *   oversized photo ever leaves the device.
 * - PDFs are passed through as-is (capped by the server at 3 MB).
 * - Privacy: the file is only read locally for re-encoding; nothing is sent
 *   anywhere except through the authenticated upload API.
 */

export const MAX_IMAGE_DIMENSION = 1568
export const IMAGE_QUALITY = 0.82
export const MAX_PDF_BYTES = 3 * 1024 * 1024

export interface PreparedFile {
  kind: AttachmentKind
  name: string
  mime: string
  /** Base64 (no data: prefix). */
  data: string
}

function base64FromCanvas(canvas: HTMLCanvasElement, quality: number): string {
  const dataUrl = canvas.toDataURL('image/jpeg', quality)
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

/** Downscale an image file to a JPEG data payload. Throws on decode failure. */
export async function prepareImageFile(file: File): Promise<PreparedFile> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not available in this browser.')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close?.()

  return {
    kind: 'photo',
    name: file.name || 'photo.jpg',
    mime: 'image/jpeg',
    data: base64FromCanvas(canvas, IMAGE_QUALITY),
  }
}

/** Read a PDF as base64 (no re-encoding). Throws when over the size cap. */
export async function preparePdfFile(file: File): Promise<PreparedFile> {
  if (file.size > MAX_PDF_BYTES) throw new Error('PDF_TOO_LARGE')
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return {
    kind: 'report',
    name: file.name || 'report.pdf',
    mime: 'application/pdf',
    data: btoa(binary),
  }
}

/** Route a picked file to the right preparer. Throws on unsupported type. */
export async function prepareAttachmentFile(file: File): Promise<PreparedFile> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    return preparePdfFile(file)
  }
  if (file.type.startsWith('image/')) {
    return prepareImageFile(file)
  }
  throw new Error('UNSUPPORTED_TYPE')
}
