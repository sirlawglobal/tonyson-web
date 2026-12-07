/**
 * Image upload. The API never touches the file: it hands out a short-lived signed ticket, and the browser sends the
 * file straight to Cloudinary. The returned address is what goes into the product's `images`.
 */
import { ApiError, http } from './client';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface UploadTicket {
  uploadUrl: string;
  apiKey: string;
  timestamp: number;
  folder: string;
  publicId: string;
  allowedFormats: string;
  signature: string;
}

/** Why a file cannot be uploaded, or null when it is fine. Checked in the browser before anything is sent. */
export function imageProblem(file: Pick<File, 'type' | 'size' | 'name'>): string | null {
  if (!IMAGE_TYPES.includes(file.type)) return `${file.name} is not a JPG, PNG or WebP image.`;
  if (file.size > MAX_IMAGE_BYTES) return `${file.name} is larger than 10 MB.`;
  return null;
}

export async function uploadImage(file: File, folder: 'products' | 'banners' = 'products'): Promise<string> {
  const problem = imageProblem(file);
  if (problem) throw new ApiError(problem, 400, 'VALIDATION_FAILED');

  const t = await http.post<UploadTicket>('/admin/uploads/sign', { folder });
  const form = new FormData();
  form.set('file', file);
  form.set('api_key', t.apiKey);
  form.set('timestamp', String(t.timestamp));
  form.set('signature', t.signature);
  form.set('folder', t.folder);
  form.set('public_id', t.publicId);
  form.set('allowed_formats', t.allowedFormats);

  let res: Response;
  try {
    res = await fetch(t.uploadUrl, { method: 'POST', body: form });
  } catch {
    throw new ApiError('Could not reach the image service. Check your connection and try again.', 0, 'NETWORK');
  }
  const body = (await res.json().catch(() => ({}))) as { secure_url?: string; error?: { message?: string } };
  if (!res.ok || !body.secure_url) throw new ApiError(body.error?.message ?? 'The image could not be uploaded.', res.status, 'UPLOAD_FAILED');
  return body.secure_url;
}
