import { solidPng } from '../src/infra/storage/png';

export { solidPng };
/** Starts with the %PDF magic bytes; enough for file-type. */
export const minimalPdf = (): Buffer =>
  Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
    'latin1',
  );
export const plainText = (): Buffer => Buffer.from('This is a text file, not an image.\n', 'utf8');
/** A real PNG followed by padding: 6 MB in total (> the 5 MB limit). */
export const oversized = (): Buffer => Buffer.concat([solidPng(400, 400), Buffer.alloc(6 * 1024 * 1024)]);
