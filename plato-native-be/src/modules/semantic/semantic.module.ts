import { Global, Module } from '@nestjs/common';
import { SemanticService } from './semantic.service';

// Global: discovery, extension and chat all use the same pool and caches.
@Global()
@Module({ providers: [SemanticService], exports: [SemanticService] })
export class SemanticModule {}
