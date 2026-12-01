import { describe, expect, it } from 'vitest';
import { ApiError } from './http';
import { uploadErrorCopy } from './upload-errors';

describe('uploadErrorCopy', () => {
  it('maps statuses', () => {
    expect(uploadErrorCopy(new DOMException('x', 'AbortError'), 'document')).toBeNull();
    expect(uploadErrorCopy(new ApiError(413, 'PAYLOAD_TOO_LARGE', 'x'), 'document')).toBe(
      'File must be 5 MB or smaller.',
    );
    expect(uploadErrorCopy(new ApiError(415, 'UNSUPPORTED_MEDIA', 'x'), 'photo')).toBe(
      'Use a JPG, PNG or WebP image.',
    );
    expect(uploadErrorCopy(new ApiError(500, 'INTERNAL', 'x'), 'photo')).toBe(
      'Upload failed. Check your connection and try again.',
    );
    expect(uploadErrorCopy(new ApiError(0, 'NETWORK', 'x'), 'document')).toBe(
      'Upload failed. Check your connection and try again.',
    );
  });
  it('400 with fieldErrors.file shows the server copy (decision 010 §5)', () => {
    const envelope = (fieldErrors?: Record<string, string[]>) => ({
      code: 'VALIDATION_FAILED' as const,
      message: 'Validation failed',
      requestId: 'r1',
      ...(fieldErrors ? { fieldErrors } : {}),
    });
    expect(
      uploadErrorCopy(
        new ApiError(
          400,
          'VALIDATION_FAILED',
          'x',
          envelope({ file: ['Image must be at least 400 × 400 pixels.'] }),
        ),
        'photo',
      ),
    ).toBe('Image must be at least 400 × 400 pixels.');
    expect(uploadErrorCopy(new ApiError(400, 'VALIDATION_FAILED', 'x', envelope()), 'photo')).toBe(
      'Upload failed. Check your connection and try again.',
    );
  });
});
