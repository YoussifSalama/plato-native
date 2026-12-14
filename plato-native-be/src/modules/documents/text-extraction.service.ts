import { Injectable } from '@nestjs/common';
import { PDFParse } from 'pdf-parse';
import * as mammoth from 'mammoth';

const MIN_TEXT_LENGTH = 20;

@Injectable()
export class TextExtractionService {
  async extract(buffer: Buffer, mimetype: string): Promise<string> {
    return (await this.extractWithPages(buffer, mimetype)).text;
  }

  // The text and, for a PDF, how many pages it has (onboarding shows "Read · 2 pages"). Word has no pages here.
  async extractWithPages(
    buffer: Buffer,
    mimetype: string,
  ): Promise<{ text: string; pages: number | null }> {
    const { text, pages } =
      mimetype === 'application/pdf'
        ? await this.extractPdf(buffer)
        : {
            text: (await mammoth.extractRawText({ buffer })).value,
            pages: null,
          };

    const trimmed = text.trim();
    if (trimmed.length < MIN_TEXT_LENGTH) {
      throw new Error('Extracted text is empty or too short to be useful');
    }
    return { text: trimmed, pages };
  }

  private async extractPdf(buffer: Buffer) {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return {
        text: result.pages.map((page) => page.text).join('\n'),
        pages: result.pages.length || null,
      };
    } finally {
      await parser.destroy();
    }
  }
}
