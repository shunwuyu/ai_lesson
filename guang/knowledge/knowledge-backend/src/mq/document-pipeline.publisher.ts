import { Injectable, Logger } from '@nestjs/common';
import { DocumentEntity } from '../document/entities/document.entity';
import { randomUUID } from 'crypto';
import {
  KG_GRAPH_EXCHANGE,
  KG_RK_BUILD_BY_IDS,
  KG_RK_DELETE,
  RAG_REINDEX_EXCHANGE,
  RAG_RK_BY_IDS,
  RAG_RK_DELETE,
  SEARCH_INDEX_EXCHANGE,
  SEARCH_RK_DELETE,
  SEARCH_RK_INDEX,
} from './mq.constants';
import {
  KgBuildMessage,
  ReindexMessage,
  SearchIndexMessage,
} from './messages/pipeline.messages';
import { RabbitMqService } from './rabbitmq.service';

@Injectable()
export class DocumentPipelinePublisher {
  private readonly logger = new Logger(DocumentPipelinePublisher.name);
  constructor(private readonly rabbit: RabbitMqService) {}
  /** 发布成功后调用：并行投递 RAG / Search / KG。 */
  async afterPublish(document: DocumentEntity) {
    console.log(document, '--------------');
    await Promise.all([
      // 触发 RAG 索引重建
      // re 不想区分"首次"还是"重发"​ 
      // 统一先删再建，逻辑简单又保险。要是分情况写，就得判断"有没有旧块"，
      // 反而容易漏。多一次空删除，换一个不用动脑的流程，划算。
      this.triggerRagReindex(document.id),
      // 触发 Search 索引重建
      this.triggerSearchIndex(document.id),
      // // 触发 图谱构建
      this.triggerKgBuild(document.id),
    ]);
  }

  /** 归档/删除后：通知 RAG / Search / KG 按文档 ID 清理 */
  async afterUnpublish(documentId: string) {
    await Promise.all([
      this.triggerRagDelete(documentId),
      this.triggerSearchDelete(documentId),
      this.triggerKgDelete(documentId),
    ]);
  }

  /** RAG：按文档 ID 重建向量块 */
  private async triggerRagReindex(documentId: string) {
    // 生产者要发的消息内容本身
    const message: ReindexMessage = {
      taskId: randomUUID(),
      type: 'BY_DOC_IDS',
      documentIds: [documentId],
    };
    // 将消息发送到 RabbitMQ 交换机
    const ok = await this.rabbit.publish(
      RAG_REINDEX_EXCHANGE,
      RAG_RK_BY_IDS,
      message,
    );
    this.logger.log(
      `RAG 重建索引${ok ? '已投递' : '投递失败'}：documentId=${documentId}, taskId=${message.taskId}`,
    );
  }

  private async triggerRagDelete(documentId: string) {
  }

  private async triggerSearchIndex(documentId: string) {
    const message: SearchIndexMessage = {
      taskId: randomUUID(),
      type: 'INDEX',
      documentId,
    };
    const ok = await this.rabbit.publish(
      SEARCH_INDEX_EXCHANGE,
      SEARCH_RK_INDEX,
      message,
    );
    this.logger.log(
      `ES 搜索索引${ok ? '已投递' : '投递失败'}：documentId=${documentId}, taskId=${message.taskId}`,
    );
  }

  private async triggerSearchDelete(documentId: string) {
  }

  private async triggerKgBuild(documentId: string) {
    
  }

  private async triggerKgDelete(documentId: string) {
  }
}