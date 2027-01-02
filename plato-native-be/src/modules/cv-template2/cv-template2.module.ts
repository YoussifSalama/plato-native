import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { CvTemplate2Service } from './cv-template2.service';

@Module({
  imports: [DocumentsModule],
  providers: [CvTemplate2Service],
  exports: [CvTemplate2Service],
})
export class CvTemplate2Module {}
