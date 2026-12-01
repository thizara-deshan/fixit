import type { PipeTransform } from '@nestjs/common';
import { UPLOAD_COPY, UPLOAD_LIMITS, type UploadKind } from '@fixit/contracts';
import { fileTypeFromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { AppError } from '../errors/app-error';

/** The fields of a multer memory-storage file that we read (no @types/multer needed). */
export interface UploadedPart {
  buffer: Buffer;
  size: number;
  originalname: string;
}

export type UploadExt = 'jpg' | 'png' | 'webp' | 'pdf';
export interface CheckedUpload {
  buffer: Buffer;
  mimeType: string; // detected from the bytes, never the client's
  ext: UploadExt;
  fileName: string; // display name only
  sizeBytes: number;
}

export const CHOOSE_FILE = 'Choose a file.'; // same copy as the M11 mock handlers
const EXT_BY_MIME: Readonly<Record<string, UploadExt>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** FileInterceptor options: memory storage (no `dest`), one file, 5 MB → multer LIMIT_FILE_SIZE → 413 (ARCH §6.3). */
export const UPLOAD_MULTER_OPTIONS = { limits: { fileSize: UPLOAD_LIMITS.maxBytes, files: 1 } };

/** Display name: no directories, no control characters, ≤ 120 characters; empty → `upload.{ext}`. */
export function cleanFileName(name: string, ext: UploadExt): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const visible = Array.from(base)
    .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
    .join('');
  const trimmed = visible.trim().slice(0, 120);
  return trimmed === '' ? `upload.${ext}` : trimmed;
}

function dimensionsOf(buffer: Buffer): { width: number; height: number } | null {
  try {
    const d = imageSize(buffer);
    return { width: d.width, height: d.height };
  } catch {
    return null;
  }
}

/** D-5: type by content (magic bytes); photos ≥ 400 × 400. Size is enforced by multer (413) and re-checked here. */
export async function inspectUpload(
  kind: UploadKind,
  part: UploadedPart | undefined,
): Promise<CheckedUpload> {
  if (part === undefined || part.size === 0) throw AppError.validation({ file: [CHOOSE_FILE] });
  if (part.size > UPLOAD_LIMITS.maxBytes)
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', UPLOAD_COPY[kind].size);
  const detected = await fileTypeFromBuffer(part.buffer);
  const allowed: readonly string[] = UPLOAD_LIMITS[kind].mimeTypes;
  const ext = detected === undefined ? undefined : EXT_BY_MIME[detected.mime];
  if (detected === undefined || ext === undefined || !allowed.includes(detected.mime))
    throw new AppError(415, 'UNSUPPORTED_MEDIA', UPLOAD_COPY[kind].type);
  if (kind === 'photo') {
    const size = dimensionsOf(part.buffer);
    if (size === null) throw new AppError(415, 'UNSUPPORTED_MEDIA', UPLOAD_COPY.photo.type);
    const min = UPLOAD_LIMITS.photo.minPx;
    if (size.width < min || size.height < min)
      throw AppError.validation({ file: [UPLOAD_COPY.photo.dimensions] });
  }
  return {
    buffer: part.buffer,
    mimeType: detected.mime,
    ext,
    fileName: cleanFileName(part.originalname, ext),
    sizeBytes: part.size,
  };
}

/** `@UploadedFile(new UploadPipe('photo'))`. Created by hand, not by DI. */
export class UploadPipe implements PipeTransform<UploadedPart | undefined, Promise<CheckedUpload>> {
  constructor(private readonly kind: UploadKind) {}
  transform(value: UploadedPart | undefined): Promise<CheckedUpload> {
    return inspectUpload(this.kind, value);
  }
}
