import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DocumentService } from './document.service';
import { DocumentController } from './document.controller';
import { FileParserService } from './parser/file-parser.service';
import { MineruParser } from './parser/mineru.parser';
import {
  DocumentContent,
  DocumentContentSchema,
} from './schemas/document-content.schema';
import { DocumentReviewService } from './document-review.service';
import { PipelineModule } from '../pipeline/pipeline.module';


@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DocumentContent.name, schema: DocumentContentSchema },
    ]),
    PipelineModule
  ],
  controllers: [DocumentController],
  providers: [
    DocumentService,
    FileParserService,
    MineruParser,
    DocumentReviewService
  ],
  exports: [DocumentService,FileParserService, DocumentReviewService],
})
export class DocumentModule {}
