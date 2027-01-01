import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { BackupService } from './backup.service';

@Module({ imports: [DocumentsModule], providers: [BackupService] })
export class BackupModule {}
