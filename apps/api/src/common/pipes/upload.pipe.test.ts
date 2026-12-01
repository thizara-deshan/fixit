import { describe, expect, it } from 'vitest';
import { minimalPdf, oversized, plainText, solidPng } from '../../../test/files';
import { AppError } from '../errors/app-error';
import { cleanFileName, inspectUpload, type UploadedPart } from './upload.pipe';

const part = (buffer: Buffer, originalname: string): UploadedPart => ({
  buffer,
  size: buffer.length,
  originalname,
});
async function failure(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('inspectUpload (D-5)', () => {
  it('accepts a PNG named .pdf as a PNG document (AC3)', async () => {
    const r = await inspectUpload('document', part(solidPng(400, 400), 'nic-front.pdf'));
    expect(r).toMatchObject({ mimeType: 'image/png', ext: 'png', fileName: 'nic-front.pdf' });
  });
  it('accepts a PDF document', async () => {
    expect((await inspectUpload('document', part(minimalPdf(), 'nic.pdf'))).mimeType).toBe('application/pdf');
  });
  it('refuses a text file named .jpg → 415 with the document copy (AC3)', async () => {
    const e = await failure(inspectUpload('document', part(plainText(), 'nic.jpg')));
    expect(e.status).toBe(415);
    expect(e.code).toBe('UNSUPPORTED_MEDIA');
    expect(e.message).toBe('Use a JPG, PNG or PDF file.');
  });
  it('refuses a PDF as a photo → 415 with the photo copy', async () => {
    const e = await failure(inspectUpload('photo', part(minimalPdf(), 'me.png')));
    expect([e.status, e.message]).toEqual([415, 'Use a JPG, PNG or WebP image.']);
  });
  it('refuses a 300 × 300 photo → 400 fieldErrors.file (AC3)', async () => {
    const e = await failure(inspectUpload('photo', part(solidPng(300, 300), 'small.png')));
    expect(e.status).toBe(400);
    expect(e.extra.fieldErrors).toEqual({ file: ['Image must be at least 400 × 400 pixels.'] });
  });
  it('accepts a 400 × 400 photo', async () => {
    expect((await inspectUpload('photo', part(solidPng(400, 400), 'me.png'))).ext).toBe('png');
  });
  it('missing or empty file → 400 Choose a file.', async () => {
    const e = await failure(inspectUpload('photo', undefined));
    expect(e.extra.fieldErrors).toEqual({ file: ['Choose a file.'] });
    expect((await failure(inspectUpload('document', part(Buffer.alloc(0), 'x.png')))).status).toBe(400);
  });
  it('over 5 MB → 413', async () => {
    expect((await failure(inspectUpload('document', part(oversized(), 'big.png')))).status).toBe(413);
  });
});

describe('cleanFileName', () => {
  it('drops directories and control characters, keeps the name', () => {
    expect(cleanFileName('C:\\fakepath\\nic\u0007 front.jpg', 'jpg')).toBe('nic front.jpg');
    expect(cleanFileName('../../etc/passwd', 'png')).toBe('passwd');
    expect(cleanFileName('   ', 'pdf')).toBe('upload.pdf');
    expect(cleanFileName('a'.repeat(200), 'png')).toHaveLength(120);
  });
});
