import { 
  Injectable,
  Logger,
  OnModuleDestroy, 
  OnModuleInit
} from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';
import type { estypes } from '@elastic/elasticsearch';
import { ConfigService } from '@nestjs/config';
import { ChunkHit, DocumentChunk } from './types/pipeline.types';

/** RAG 分块向量索引名 */
const CHUNK_INDEX = 'kh_chunk';

@Injectable()
export class VectorIndexService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VectorIndexService.name);
  private es: Client | null = null;
  private readonly esEnabled: boolean;
  private readonly embeddingDims: number;

  constructor(private readonly config: ConfigService) {
    this.esEnabled =
      this.config.get<string>('ELASTICSEARCH_ENABLED', 'true') !== 'false';
    this.embeddingDims = Number(config.get('EMBEDDING_DIMENSION', 1024));
  }
  async onModuleInit() {
    if (!this.esEnabled) {
      this.logger.warn('Elasticsearch 已禁用，RAG 向量索引将跳过写入');
      return;
    }

    const node = this.config.get(
      'ELASTICSEARCH_NODE',
      'http://localhost:9200',
    );
    this.es = new Client({ node });
    try {
      // 检查连接状态
      const health = await this.es.cluster.health();
      this.logger.log(
        `VectorIndex ES 已连接：${node}, status=${health.status}`,
      );
      await this.createIndexIfNotExists();
      await this.ensureVisibilityMapping();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Elasticsearch 不可用，RAG 向量写入将跳过：${message}`);
      this.es = null;
    }
  }
  async onModuleDestroy() {
    await this.es?.close();
  }

  /**
   * 创建 kh_chunk 索引（dense_vector + IK）。
   * document_id 用 keyword：雪花 ID 以字符串传递，避免 JS long 精度问题。
   */
  private async createIndexIfNotExists() {
    if (!this.es) return;

    const exists = await this.es.indices.exists({ index: CHUNK_INDEX });
    if (exists) return;

    try {
      // 创建索引
      await this.es.indices.create({
        index: CHUNK_INDEX,
        // 索引设置
        settings: {
          // 数据太多一台机器装不下、扛不住时，切成几片分开放到不同机器，存得下还能并行搜，更快。
          // 分片数，1 个分片
          number_of_shards: 1,
          // 复制数，0 个复制
          // 副本数，就是每片数据额外存几份备份。设0就是不备份，设1就是多存一份。
          // 备份能扛住节点宕机、还能分担查询，但占空间、写的时候也要同步。
          number_of_replicas: 0,
          // 刷新间隔，5 秒
          // ES 写入的数据先放在内存缓冲区，不是马上能搜到。
          // refresh_interval 就是隔多久把缓冲区"刷一下"，刷完这批数据才对搜索可见。
          refresh_interval: '5s',
        },
        mappings: {
          properties: {
            // 当成一个完整字符串，别拆词。
            // 不然 chunk_id="abc-123" 会被拆成 abc、123
            chunk_id: { type: 'keyword' },
            document_id: { type: 'keyword' },
            // 会分词的字段
            document_title: {
              type: 'text',
              // 分词器，把文本拆分成单词。 
              // 存的时候拆的细， 提高召回率， 搜的时候拆的粗， 提高准确率。
              analyzer: 'ik_max_word',
              search_analyzer: 'ik_smart',
              //给同一个标题字段再开一个"精确模式"的副本
              // 同一个标题既能被"退款"搜到，也能按完整标题精确筛选。
              fields: { keyword: { type: 'keyword' } },
            },
            content: {
              type: 'text',
              analyzer: 'ik_max_word',
              search_analyzer: 'ik_smart',
            },
            heading: { type: 'keyword' },
            // 分块索引，用于分页查询
            chunk_index: { type: 'integer' },
            // 总分块数，用于分页查询
            total_chunks: { type: 'integer' },
            category_id: { type: 'keyword' },
            author_id: { type: 'keyword' },
            team_id: { type: 'keyword' },
            is_public: { type: 'boolean' },
            // 文档状态，0=草稿，1=已发布
            doc_status: { type: 'integer' },
            publish_time: { type: 'date' },
            indexed_at: { type: 'date' },
            embedding: {
              type: 'dense_vector',
              dims: this.embeddingDims,
              index: true,
              similarity: 'cosine',
            },
          },
        },
      });
      this.logger.log(
        `ES 索引创建成功：index=${CHUNK_INDEX}, dims=${this.embeddingDims}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('resource_already_exists')) {
        return;
      }
      this.logger.error(`ES 索引创建失败：${message}`);
      throw error;
    }
  }

  /** 已有索引补可见性字段（旧 mapping 没有 is_public） */
  private async ensureVisibilityMapping() {
    if (!this.es) return;
    try {
      await this.es.indices.putMapping({
        index: CHUNK_INDEX,
        properties: {
          is_public: { type: 'boolean' },
          author_id: { type: 'keyword' },
          team_id: { type: 'keyword' },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`kh_chunk 可见性 mapping 更新失败：${message}`);
    }
  }

  /** bulk 写入 / 覆盖 chunk（_id = chunkId）。 */
  async indexChunks(chunks: DocumentChunk[]) {
    if (!chunks.length) return;

    if (!this.es) {
      this.logger.warn(
        `跳过向量索引写入（ES 不可用）：chunks=${chunks.length}`,
      );
      return;
    }

    await this.createIndexIfNotExists();
    // 批量操作，每个 chunk 对应一个 index 操作
    const operations = chunks.flatMap((chunk) => [
      { index: { _index: CHUNK_INDEX, _id: chunk.chunkId } },
      this.buildDocMap(chunk),
    ]);
    // 执行批量操作
    const response = await this.es.bulk({
      refresh: true,
      operations,
    });

    if (response.errors) {
      const failed = response.items
        .filter((item) => item.index?.error)
        .map(
          (item) =>
            `${item.index?._id}: ${item.index?.error?.reason ?? 'unknown'}`,
        );
      this.logger.error(`ES 批量索引部分失败：${failed.join(', ')}`);
      throw new Error(`ES 批量索引部分失败：${failed.length} 条`);
    }

    this.logger.log(`ES 批量索引成功：${chunks.length} chunks → ${CHUNK_INDEX}`);
  }
  // 把切片对象转成 ES 要存的文档格式：字段改名对齐 mapping、空值补默认、带上向量和时间戳。
  private buildDocMap(chunk: DocumentChunk): Record<string, unknown> {
    const doc: Record<string, unknown> = {
      chunk_id: chunk.chunkId,
      document_id: chunk.documentId,
      document_title: chunk.documentTitle,
      content: chunk.content,
      heading: chunk.heading ?? null,
      chunk_index: chunk.chunkIndex,
      total_chunks: chunk.totalChunks,
      category_id: chunk.categoryId ?? null,
      author_id: chunk.authorId ?? null,
      team_id: chunk.teamId ?? null,
      is_public: chunk.isPublic ?? false,
      doc_status: chunk.docStatus ?? null,
      publish_time: chunk.publishTime ?? null,
      indexed_at: new Date().toISOString(),
    };
    if (chunk.embedding?.length) {
      doc.embedding = chunk.embedding;
    }
    return doc;
  }
}