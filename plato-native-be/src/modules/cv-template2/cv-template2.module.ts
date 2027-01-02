import { Module } from '@nestjs/common';
import { CvTemplate2Service } from './cv-template2.service';

@Module({ providers: [CvTemplate2Service], exports: [CvTemplate2Service] })
export class CvTemplate2Module {}
