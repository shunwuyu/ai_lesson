import { Global, Module } from '@nestjs/common';
import { PipelineOrchestrator } from './pipeline.orchestrator';
import { MongooseModule } from '@nestjs/mongoose';
import {
  DocumentContent,
  DocumentContentSchema,
} from '../document/schemas/document-content.schema';
import { ChunkingService } from './chunking.service';
import { EmbeddingService } from './embedding.service';
import { VectorIndexService } from './vector-index.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DocumentContent.name, schema: DocumentContentSchema },
    ]),
  ],
  providers: [
    EmbeddingService,
    PipelineOrchestrator,
    ChunkingService,
    VectorIndexService,
  ],
  exports: [PipelineOrchestrator, EmbeddingService, VectorIndexService],
})
export class PipelineModule {}