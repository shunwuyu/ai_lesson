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


@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DocumentContent.name, schema: DocumentContentSchema },
    ]),
  ],
  controllers: [DocumentController],
  providers: [
    DocumentService,
    FileParserService,
    MineruParser,
  ],
  exports: [DocumentService,FileParserService],
})
export class DocumentModule {}
