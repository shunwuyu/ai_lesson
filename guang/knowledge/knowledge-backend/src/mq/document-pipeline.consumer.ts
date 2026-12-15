import { Injectable, Logger } from '@nestjs/common';
// `ConsumeMessage` 是 amqplib 里消费队列拿到的消息对象，包含消息体、属性、投递信息，用来确认 / 拒绝消息。
import { ConsumeMessage } from 'amqplib';
import { RabbitMqService } from './rabbitmq.service';
import {
  KG_GRAPH_QUEUE,
  RAG_REINDEX_QUEUE,
  SEARCH_INDEX_QUEUE,
} from './mq.constants';
import { PipelineOrchestrator } from '../pipeline/pipeline.orchestrator';
import {
  KgBuildMessage,
  ReindexMessage,
  SearchIndexMessage,
} from './messages/pipeline.messages';

@Injectable()
export class DocumentPipelineConsumer {
  private readonly logger = new Logger(DocumentPipelineConsumer.name);
  constructor(
    private readonly rabbit: RabbitMqService,
    private readonly orchestrator: PipelineOrchestrator,
  ) {
    // 给 kh.rag.reindex.queue 这个队列挂一个回调函数：消息一到就自动调 handleRag 去处理。
    this.rabbit.registerHandler(RAG_REINDEX_QUEUE, (msg) =>
      this.handleRag(msg),
    );
    this.rabbit.registerHandler(SEARCH_INDEX_QUEUE, (msg) =>
      this.handleSearch(msg),
    );
    this.rabbit.registerHandler(KG_GRAPH_QUEUE, 
      (msg) => this.handleKg(msg)
    );
  }
  /** RAG：分块 → 向量化 → ES kh_chunk（dense_vector） */
  private async handleRag(msg: ConsumeMessage) {
    console.log(msg, '-----msg----');
    const body = this.parseJson<ReindexMessage>(msg);
    this.logger.log(
      `[RAG] type=${body.type}, taskId=${body.taskId}, documentIds=${JSON.stringify(body.documentIds ?? [])}`,
    );
    // // 编排器
    await this.orchestrator.handleRagReindex(body.type, body.documentIds);
  }

  /** Search：文档级关键词索引（Elasticsearch kh_document） */
  private async handleSearch(msg: ConsumeMessage) {
    console.log(msg, '---------');
    const body = this.parseJson<SearchIndexMessage>(msg);
    this.logger.log(
      `[Search] type=${body.type}, taskId=${body.taskId}, documentId=${body.documentId}`,
    );
    // await this.orchestrator.handleSearchIndex(body.type, body.documentId);
  }

  /** KG：分块 → 抽实体关系 → Neo4j */
  private async handleKg(msg: ConsumeMessage) {
    console.log(msg, '---------');
    const body = this.parseJson<KgBuildMessage>(msg);
    this.logger.log(
      `[KG] type=${body.type}, taskId=${body.taskId}, documentIds=${JSON.stringify(body.documentIds ?? [])}`,
    );
    // await this.orchestrator.handleKgBuild(body.type, body.documentIds);
  }

  private parseJson<T>(msg: ConsumeMessage): T {
    // msg.content 是 Buffer（字节流）
    return JSON.parse(msg.content.toString('utf8')) as T;
  }
}