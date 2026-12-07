import { Injectable, Logger } from '@nestjs/common';
import { DocumentEntity } from '../document/entities/document.entity';

@Injectable()
export class DocumentPipelinePublisher {
  /** 发布成功后调用：并行投递 RAG / Search / KG。 */
  async afterPublish(document: DocumentEntity) {
    await Promise.all([]);
  }
}