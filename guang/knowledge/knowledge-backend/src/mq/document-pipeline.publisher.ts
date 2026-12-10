import { Injectable, Logger } from '@nestjs/common';
import { DocumentEntity } from '../document/entities/document.entity';
import { randomUUID } from 'crypto';
import { ReindexMessage } from './messages/pipeline.messages'
import {
  RAG_REINDEX_EXCHANGE,
  RAG_RK_BY_IDS
} from './mq.constants';
import { RabbitMqService } from './rabbitmq.service';

@Injectable()
export class DocumentPipelinePublisher {
  constructor(private readonly rabbit: RabbitMqService) {}
  /** 发布成功后调用：并行投递 RAG / Search / KG。 */
  async afterPublish(document: DocumentEntity) {
    console.log(document, '--------------');
    await Promise.all([
      // 触发 RAG 索引重建
      this.triggerRagReindex(document.id),
      // 触发 Search 索引重建
      // this.triggerSearchIndex(document.id),
      // // 触发 图谱构建
      // this.triggerKgBuild(document.id),
    ]);
  }

  /** RAG：按文档 ID 重建向量块 */
  private async triggerRagReindex(documentId: string) {
    const message: ReindexMessage = {
      taskId: randomUUID(),
      type: 'BY_DOC_IDS',
      documentIds: [documentId],
    };
    const ok = await this.rabbit.publish(
      RAG_REINDEX_EXCHANGE,
      RAG_RK_BY_IDS,
      message,
    );
  }

  async publish(
    exchange: string,
    routingKey: string,
    payload: unknown,
  ): Promise<boolean> {
    return true;
  }

}