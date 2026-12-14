import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
// 递归按分隔符切分文本的分割器，优先用换行、空格等逐层拆分，尽量保证句子语义完整。
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { DocumentChunk } from './types/pipeline.types';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ChunkingService {
  private readonly logger = new Logger(ChunkingService.name);
  private readonly splitter: RecursiveCharacterTextSplitter;
  /**
   * token → 字符的粗略换算系数。
   * 中英文混合场景偏保守：约 1 token ≈ 2 字符。
   */
  // static 是静态属性 所有实例共享
  private static readonly CHARS_PER_TOKEN = 2.0;
  /** 匹配块内 Markdown ATX 标题行 */
  // `^`：行开头（因为有 `m` 多行模式，匹配每一行的开头）
  // `(#{1,6})`：捕获组 1，匹配 1～6 个 `#`，对应 Markdown 一级到六级标题
  // `\s+`：一个或多个空白（# 后面必须有空格，符合标准 md 标题）
  // `(.+)`：捕获组 2，标题正文，至少一个字符
  // `$`：行末尾（多行模式下为每行结尾）
  // `m`：多行修饰符，让 `^` / `$` 匹配每行首尾，而不是整个字符串首尾
  // **匹配标准 Markdown 标题行，捕获 # 数量和标题文字。**
  private static readonly HEADING_LINE = /^(#{1,6})\s+(.+)$/m;

  constructor(config: ConfigService) {
    const chunkSizeTokens = Number(config.get('RAG_CHUNK_SIZE', 512));
    const chunkOverlapTokens = Number(config.get('RAG_CHUNK_OVERLAP', 64));
    // 把 token 目标换算成字符数来切块，512 token ≈ 1024 字符，控制每块大小。
    const chunkSize = Math.floor(
      chunkSizeTokens * ChunkingService.CHARS_PER_TOKEN,
    );
    const chunkOverlap = Math.floor(
      chunkOverlapTokens * ChunkingService.CHARS_PER_TOKEN,
    );

    // 内置 markdown 分隔符未含 H1（\n# ），补上以免一级标题不切分
    this.splitter = new RecursiveCharacterTextSplitter({
      chunkSize,
      chunkOverlap,
      // 保持分隔符，避免切分到标题行
      keepSeparator: true,
      separators: [
        '\n# ',
        // 返回一套**专门适配 Markdown 的优先级分隔符数组**
        // 分隔符本身会保留在块里，标题不会被切丢。
        ...RecursiveCharacterTextSplitter.getSeparatorsForLanguage('markdown'),
      ],
    });
  }

  /**
   * 将一篇文档正文切成可索引的 DocumentChunk 列表。
   *
   * @param params.content  Markdown 正文
   * @param params.documentId 文档雪花 ID（写入 chunk 元数据，供按文档删除）
   * @param params.documentTitle 文档标题（检索展示用）
   * @returns 分块结果；内容为空时返回 []
   */
  async chunk(params: {
    content: string;
    documentId: string;
    documentTitle: string;
    categoryId?: string | null;
    authorId?: string | null;
    teamId?: string | null;
    isPublic?: boolean;
    docStatus?: number | null;
    publishTime?: string | null;
  }): Promise<DocumentChunk[]> {
    const { content, documentId, documentTitle } = params;
    if (!content?.trim()) {
      this.logger.warn(`文档内容为空，跳过分块：documentId=${documentId}`);
      return [];
    }

    const texts = await this.splitter.splitText(content);
    
    const chunks: DocumentChunk[] = [];
    // 记录当前章节标题，用于后续块补上上下文
    let currentHeading: string | null = null;
    for (const text of texts) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      // 切块时遇到 Markdown 标题就记下 currentHeading
      // 同一章节后面的块本身不带标题行，就手动把标题拼到块内容前面。
      // 这样用户搜到某个块时，能看出它属于哪一节，不会一头雾水——检索命中带上下文。
      // 因为切块是按长度机械切的，一个章节常常横跨好几块，只有第一块带标题，后面的块光秃秃的。
      // 用户搜"退款"时，后面几块讲的是具体步骤、压根没"退款"二字，就搜不到。
      // 把标题补上去，这些块就都带上了关键词，既更容易被检索命中，召回后用户也能一眼看出这属于哪节。
      const headingInChunk = this.extractHeading(trimmed);
      if (headingInChunk) {
        currentHeading = headingInChunk;
      }

      // 同章节后续块通常不含标题行：前缀补上，便于检索命中时带上下文
      let chunkContent = trimmed;
      if (currentHeading && !ChunkingService.HEADING_LINE.test(trimmed)) {
        chunkContent = `${currentHeading}\n\n${trimmed}`;
      }

      chunks.push({
        // 文档 ID + 块序号经 SHA256 哈希算出的一串字符串
        chunkId: createHash('sha256')
          .update(`${documentId}:${chunks.length}`)
          .digest('hex')
          .slice(0, 64),
        documentId,
        documentTitle,
        content: chunkContent,
        heading: currentHeading,
        chunkIndex: chunks.length,
        totalChunks: 0,
        categoryId: params.categoryId,
        authorId: params.authorId,
        teamId: params.teamId,
        isPublic: params.isPublic,
        docStatus: params.docStatus,
        publishTime: params.publishTime,
      });
    }
    const total = chunks.length;
    chunks.forEach((c) => {
      c.totalChunks = total;
    });

    this.logger.debug(
      `文档分块完成：documentId=${documentId}, totalChunks=${total}`,
    );
    return chunks;
  }
  /** 取块内第一个 ATX 标题文案（不含 #） */
  private extractHeading(text: string): string | null {
    const match = text.match(ChunkingService.HEADING_LINE);
    return match?.[2]?.trim() || null;
  }
}