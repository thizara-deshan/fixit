import { fileTypeFromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { describe, expect, it } from 'vitest';
import { solidPng } from './png';

describe('solidPng', () => {
  it('is a PNG of the requested size', async () => {
    const bytes = solidPng(400, 300);
    expect((await fileTypeFromBuffer(bytes))?.mime).toBe('image/png');
    expect(imageSize(bytes)).toMatchObject({ width: 400, height: 300, type: 'png' });
  });
  it('stays small (deflated)', () => {
    expect(solidPng(400, 400).length).toBeLessThan(10_000);
  });
});
