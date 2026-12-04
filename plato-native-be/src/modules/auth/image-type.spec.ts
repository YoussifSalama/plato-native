import { imageType } from './image-type';

describe('imageType: the bytes decide, not the file name or claimed type', () => {
  it('knows JPG, PNG and WebP; refuses anything else', () => {
    expect(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toEqual({
      ext: 'jpg',
      mime: 'image/jpeg',
    });
    expect(
      imageType(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
      ),
    ).toEqual({ ext: 'png', mime: 'image/png' });
    expect(imageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toEqual({
      ext: 'webp',
      mime: 'image/webp',
    });
    expect(
      imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    ).toBeNull();
    expect(imageType(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});
