import { Module } from '@nestjs/common';
import { DocumentService } from './document.service';
import { DocumentController } from './document.controller';
import { FileParserService } from './parser/file-parser.service';

@Module({
  controllers: [DocumentController],
  providers: [
    DocumentService,
    FileParserService,
  ],
  exports: [DocumentService,FileParserService],
})
export class DocumentModule {}
