import { Injectable, Logger } from '@nestjs/common';
import { PipelineDocument } from './types/pipeline.types';
import { EntityManager } from 'typeorm';
import {
  DocumentEntity,
  DocumentStatus
} from '../document/entities/document.entity';
import { InjectEntityManager } from '@nestjs/typeorm';
import { InjectModel } from '@nestjs/mongoose';
import {
  DocumentContent,
  DocumentContentDocument,
} from '../document/schemas/document-content.schema';
import { Model } from 'mongoose';
import { ChunkingService } from './chunking.service';
import { EmbeddingService } from './embedding.service';
import { VectorIndexService } from './vector-index.service';
import { SearchIndexService } from './search-index.service';
import { GraphBuildService } from './graph-build.service';

// 管道编排器
@Injectable()
export class PipelineOrchestrator {
  private readonly logger = new Logger(PipelineOrchestrator.name);
  constructor(
    @InjectEntityManager()
    private readonly em: EntityManager,
    @InjectModel(DocumentContent.name)
    private readonly contentModel: Model<DocumentContentDocument>,
    private readonly chunkingService: ChunkingService,
    private readonly embeddingService: EmbeddingService,
    private readonly vectorIndexService: VectorIndexService,
    private readonly searchIndexService: SearchIndexService,
    private readonly graphBuildService: GraphBuildService,
  ) {}
  /**
   * 处理 RAG 重建 / 删除消息。
   *
   * 重建流水线（单文档）：清旧块 → Chunking → Embedding → 写入 ES kh_chunk
   */
  async handleRagReindex(type: string, documentIds?: string[]) {
    // 同一队列会收到"重建"和"删除"两种消息，先按 type 分流
    if (type === 'DELETE_BY_DOC_IDS' && documentIds?.length) {
      for (const id of documentIds) {
        // await this.vectorIndexService.deleteByDocId(id);
      }
      return;
    }

    if (type !== 'BY_DOC_IDS' || !documentIds?.length) {
      this.logger.warn(`忽略未支持的 RAG 消息：type=${type}`);
      return;
    }

    const docs = await this.loadDocumentsByIds(documentIds);
    console.log(docs);
    this.logger.log(`RAG 开始索引：type=${type}, total=${docs.length}`);

    for (const doc of docs) {
      try {
        await this.reindexOne(doc);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`RAG 索引失败：documentId=${doc.id}, ${message}`);
      }
    }
  }

  /**
   * 处理 Search 索引消息。
   * INDEX：按 documentId 从 Postgres + Mongo 拉全文，写入 ES kh_document。
   * DELETE：按 documentId 删除。
   */
  async handleSearchIndex(type: string, documentId: string) {
    if (type === 'DELETE') {
      
    }

    if (type === 'INDEX') {
      const docs = await this.loadDocumentsByIds([documentId]);
      const doc = docs[0];
      if (!doc) {
        this.logger.warn(`Search INDEX 文档不存在：documentId=${documentId}`);
        return;
      }

      await this.searchIndexService.indexDocument(this.toSearchIndexDoc(doc));
      return;
    }
    this.logger.warn(`忽略未支持的 Search 消息：type=${type}`);
  }

  /**
   * 处理 KG 建图消息。
   * BUILD_*：读正文 → 分块 → 抽实体关系 → 写 Neo4j
   * DELETE_*：删文档节点及其 chunk / 孤儿实体
   */
  async handleKgBuild(type: string, documentIds?: string[]) {
    if (type === 'DELETE_BY_DOC_IDS' && documentIds?.length) {
      for (const id of documentIds) {
        // await this.graphBuildService.deleteForDocument(id);
      }
      return;
    }

    const docs =
      type === 'BUILD_BY_DOC_IDS' && documentIds?.length
        ? await this.loadDocumentsByIds(documentIds)
        : type === 'BUILD_ALL'
          ? await this.loadAllPublishedDocuments()
          : [];

    if (!docs.length) {
      this.logger.warn(`忽略未支持或空的 KG 消息：type=${type}`);
      return;
    }

    this.logger.log(`KG 开始建图：type=${type}, total=${docs.length}`);
    await this.graphBuildService.buildBatch(docs);
  }

  /** 单篇：分块 → 批量嵌入 → 落库 */
  private async reindexOne(doc: PipelineDocument) {
    if (!doc.content?.trim()) {
      this.logger.warn(`文档内容为空，跳过 RAG：documentId=${doc.id}`);
      return;
    }

    // 先清旧块，避免重复发布时脏数据残留
    // await this.vectorIndexService.deleteByDocId(doc.id);
    // 分块服务
    const chunks = await this.chunkingService.chunk({
      content: doc.content,
      documentId: doc.id,
      documentTitle: doc.title,
      categoryId: doc.categoryId,
      authorId: doc.authorId,
      teamId: doc.teamId,
      isPublic: doc.isPublic,
      docStatus: doc.status,
      publishTime: this.toIsoDate(doc.publishTime),
    });

    console.log(chunks);

    if (!chunks.length) return;

    const embeddings = await this.embeddingService.embedBatch(
      chunks.map((c) => c.content),
    );

    for (let i = 0; i < chunks.length; i++) {
      chunks[i].embedding = embeddings[i];
    }
    // 可以。ES 从 7.x 起就支持 dense_vector 字段类型，专门存浮点向量。
    // K-Nearest Neighbors 
    //  IVF 把向量切成一堆"簇"，搜的时候只挑最像的几个簇进去找 图书分馆
    // 存进去后能跑 kNN 近似最近邻搜索，还能和 BM25 关键词检索混着做混合搜索
    // （这个项目就是 BM25 + kNN 再 RRF 融合）。

    // 好处是向量和文本存在同一个索引、同一套查询里搞定，不用单独再搭个 
    // Milvus/Pinecone 之类的向量库。缺点就是超大规模时性能不如专业向量库，但这个项目规模够用。
    await this.vectorIndexService.indexChunks(chunks);
    this.logger.log(
      `RAG 索引完成：documentId=${doc.id}, chunks=${chunks.length}`,
    );
  }

  /** ES date 字段需要 ISO-8601；Date#toString() 会被拒绝 */
  private toIsoDate(value?: Date | string | null): string | null {
    if (value == null) return null;
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  /** 按 ID 列表加载元数据 + Mongo 正文 */
  private async loadDocumentsByIds(ids: string[]): Promise<PipelineDocument[]> {
    const result: PipelineDocument[] = [];
    for (const id of ids) {
      const doc = await this.em.findOne(DocumentEntity, {
        where: { id, deleted: false },
      });
      if (!doc) continue;
      const contentDoc = await this.contentModel
        .findOne({ _id: doc.contentId, deleted: false })
        // 仅返回 content 字段
        .lean();
      result.push(this.toPipelineDoc(doc, contentDoc?.content ?? ''));
    }
    return result;
  }

  private toPipelineDoc(
    doc: DocumentEntity,
    content: string,
  ): PipelineDocument {
    return {
      id: doc.id,
      title: doc.title,
      content,
      summary: doc.summary,
      categoryId: doc.categoryId,
      authorId: doc.authorId,
      teamId: doc.teamId,
      status: doc.status,
      tags: doc.tags,
      isPublic: doc.isPublic,
      viewCount: doc.viewCount,
      likeCount: doc.likeCount,
      commentCount: doc.commentCount,
      publishTime: doc.publishTime,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /** Postgres 元数据 + Mongo 全文 → ES kh_document 文档 */
  // 写入 ES 前的字段整理器：从完整文档里挑出检索要用的字段，统一日期格式、补齐空值，打包成一条干净的索引记录。
  private toSearchIndexDoc(doc: PipelineDocument): Record<string, unknown> {
    return {
      id: doc.id,
      title: doc.title,
      summary: doc.summary ?? null,
      content: doc.content ?? '',
      categoryId: doc.categoryId ?? null,
      tags: doc.tags ?? null,
      status: doc.status,
      isPublic: doc.isPublic,
      viewCount: doc.viewCount,
      likeCount: doc.likeCount,
      commentCount: doc.commentCount,
      authorId: doc.authorId ?? null,
      teamId: doc.teamId ?? null,
      publishTime: this.toIsoDate(doc.publishTime),
      createdAt: this.toIsoDate(doc.createdAt),
      updatedAt: this.toIsoDate(doc.updatedAt),
    };
  }

  /** 加载全部已发布且未删除的文档（BUILD_ALL） */
  private async loadAllPublishedDocuments(): Promise<PipelineDocument[]> {
    const docs = await this.em.find(DocumentEntity, {
      where: { deleted: false, status: DocumentStatus.Published },
    });
    const result: PipelineDocument[] = [];
    for (const doc of docs) {
      const contentDoc = await this.contentModel
        .findOne({ _id: doc.contentId, deleted: false })
        .lean();
      result.push(this.toPipelineDoc(doc, contentDoc?.content ?? ''));
    }
    return result;
  }
}