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
import { SearchIndexService } from './search-index.service';
import { GraphBuildService } from './graph-build.service';
import { ExtractionService } from './extraction.service';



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
    SearchIndexService,
    GraphBuildService,
    ExtractionService,
  ],
  exports: [PipelineOrchestrator, EmbeddingService, VectorIndexService],
})
export class PipelineModule {}