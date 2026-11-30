import { Module } from '@nestjs/common';
import { DocumentService } from './document.service';
import { DocumentController } from './document.controller';
import { FileParserService } from './parser/file-parser.service';
import { MineruParser } from './parser/mineru.parser';


@Module({
  controllers: [DocumentController],
  providers: [
    DocumentService,
    FileParserService,
    MineruParser,
  ],
  exports: [DocumentService,FileParserService],
})
export class DocumentModule {}
