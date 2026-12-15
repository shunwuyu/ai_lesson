import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';

/** ES 文档级全文检索索引名 */
const ES_INDEX = 'kh_document';

/**
 * 文档级全文搜索索引
 *
 * <p>与 RAG 向量索引的区别：</p>
 * - 这里是「整篇文档」一条记录（标题/摘要/全文），给关键词搜索用
 * - RAG 是「多块 + 向量」，给后续对话检索预留
 *
 * <p>仅写入 Elasticsearch `kh_document`；ES 不可用时跳过写入并打日志。</p>
 */
@Injectable()
export class SearchIndexService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchIndexService.name);
  private es: Client | null = null;
  private readonly esEnabled: boolean;
  constructor(private readonly config: ConfigService) {
    this.esEnabled =
      this.config.get<string>('ELASTICSEARCH_ENABLED', 'true') !== 'false';
  }
  async onModuleInit() {
    if (!this.esEnabled) {
      this.logger.warn('Elasticsearch 已禁用，搜索索引将跳过写入');
      return;
    }

    const node = this.config.get(
      'ELASTICSEARCH_NODE',
      'http://localhost:9200',
    );
    this.es = new Client({ node });
    try {
      const health = await this.es.cluster.health();
      this.logger.log(`SearchIndex ES 已连接：${node}, status=${health.status}`);
      await this.ensureEsIndex();
      await this.ensureVisibilityMapping();
    } catch(error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Elasticsearch 不可用，搜索索引将跳过写入：${message}`);
      this.es = null;
    }
  }
  async onModuleDestroy() {
    await this.es?.close();
  }

   /** 中文：写入细切（ik_max_word），检索粗切（ik_smart） */
  private readonly ikText = {
    type: 'text' as const,
    // 写入时`ik_max_word` 细切，尽量多存词以提高召回
    analyzer: 'ik_max_word',
    // 搜索时`ik_smart` 粗切，节省算力并贴近自然语义。
    search_analyzer: 'ik_smart',
  };

  /** 索引不存在则创建（title / summary / content 用 IK） */
  private async ensureEsIndex() {
    if (!this.es) return;
    const exists = await this.es.indices.exists({ index: ES_INDEX });
    if (exists) return;

    await this.es.indices.create({
      index: ES_INDEX,
      mappings: {
        properties: {
          id: { type: 'keyword' },
          title: this.ikText,
          summary: this.ikText,
          content: this.ikText,
          tags: { type: 'keyword' },
          status: { type: 'integer' },
          categoryId: { type: 'keyword' },
          authorId: { type: 'keyword' },
          teamId: { type: 'keyword' },
          isPublic: { type: 'boolean' },
          publishTime: { type: 'date' },
        },
      },
    })
  }

  /** 已有索引补可见性字段（旧 mapping 没有 isPublic） */
   
  private async ensureVisibilityMapping() {
    if (!this.es) return;
    try {
      // 给 ES 补一份"字段说明书"：哪个字段是啥类型，让它按规矩存取。
      await this.es.indices.putMapping({
        index: ES_INDEX,
        properties: {
          // 可见性字段
          // isPublic 这是个"开关"，只有开（true）和关（false）两种值，别当成文字。
          // 这样筛选"公开的文档"时，ES 直接按开关过滤，干净利落，不会出岔子。
          isPublic: { type: 'boolean' },
          // 这字段是一整块，别拆开 
          // teamId = "team-123"，如果是 text，ES 会拆成 team、123 这种词
          // 搜 team 也能命中；设成 keyword 就只认完整的 team-123，精确匹配。
          teamId: { type: 'keyword' },
          // 作者可见性字段
          authorId: { type: 'keyword' },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`kh_document 可见性 mapping 更新失败：${message}`);
    }
  }

  /**
   * Upsert 一篇文档的搜索记录（含 Mongo 全文）。
   */
  async indexDocument(doc: Record<string, unknown>) {
    if (!this.es) {
      this.logger.warn(
        `跳过搜索索引写入（ES 不可用）：documentId=${String(doc.id)}`,
      );
      return;
    }

    const id = String(doc.id);
    await this.es.index({
      index: ES_INDEX,
      id,
      document: {
        ...doc,
        indexedAt: new Date().toISOString(),
      },
      refresh: true,
    });

    this.logger.log(`搜索索引已写入 ES：documentId=${id}`);
  }

  // 文档发布后如果只改了"公不公开、归哪个团队、作者是谁"，
  // 不用整篇重索引，只把 ES 里这条记录的这三个字段局部改一下，快且省事。
  async updateVisibility(
    documentId: string,
    vis: { isPublic: boolean; teamId: string | null; authorId: string | null },
  ) {
    if (!this.es) {
      this.logger.warn(
        `跳过搜索可见性更新（ES 不可用）：documentId=${documentId}`,
      );
      return;
    }
    try {
      await this.es.update({
        index: ES_INDEX,
        id: documentId,
        doc: {
          isPublic: vis.isPublic,
          teamId: vis.teamId,
          authorId: vis.authorId,
        },
        refresh: true,
      });
      this.logger.log(`搜索索引可见性已更新：documentId=${documentId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `搜索索引可见性更新失败：documentId=${documentId}, ${message}`,
      );
    }
  }

  /** 下架 / 删除时从 ES 移除 */
  async deleteDocument(documentId: string) {
    if (!this.es) {
      this.logger.warn(
        `跳过搜索索引删除（ES 不可用）：documentId=${documentId}`,
      );
      return;
    }

    try {
      await this.es.delete({
        index: ES_INDEX,
        id: documentId,
        refresh: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('404')) {
        this.logger.warn(`ES 删除失败：documentId=${documentId}, ${message}`);
      }
    }

    this.logger.log(`搜索索引已删除：documentId=${documentId}`);
  }

}