import { 
  Injectable, 
  BadRequestException, 
  NotFoundException,
  ForbiddenException,
  // 日志记录器
  Logger 
} from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.interface';
import { UploadParseDto } from './dto/upload-parse.dto';
import {
  decodeUploadFilename,
  getExtension,
  titleFromFilename
} from './parser/utils/markdown.util';
import { FileParserService } from './parser/file-parser.service';
import { RustfsService } from '../storage/rustfs.service';
import {
  DocumentStatus
} from './document-status';
import { CreateDocumentDto } from './dto/create-document.dto';
import { nextSnowflakeId } from '../common/snowflake-id';
// 用来注入指定的 Mongoose Model，方便在服务里操作 MongoDB 集合。
import { InjectModel } from '@nestjs/mongoose';
// 给**注入进来的文档模型**做 TS 类型标注
import { Model } from 'mongoose';
import {
  // 文档正文（MongoDB）
  DocumentContent,
  // 文档正文（MongoDB）的文档类型
  DocumentContentDocument,
} from './schemas/document-content.schema';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { DocumentEntity } from './entities/document.entity';
import { 
  canWriteDocument,
} from './document-access';
import {
  canPublishFrom
} from './document-status'
import { DocumentPipelinePublisher } from '../mq/document-pipeline.publisher';
import { DocumentReviewService } from './document-review.service';

@Injectable()
export class DocumentService {
  // 日志记录器
  // `DocumentService.name` 拿到类名字符串 `DocumentService`，传给日志器，用来标记这条日志是这个服务输出的，方便排查。
  private readonly logger = new Logger(DocumentService.name);
  constructor(
    @InjectEntityManager()
    private readonly em: EntityManager,
    @InjectModel(DocumentContent.name)
    private readonly contentModel: Model<DocumentContentDocument>,
    // 文件解析服务 
    private readonly fileParserService: FileParserService,
    private readonly rustfs: RustfsService,
    private readonly reviewService: DocumentReviewService,
    private readonly pipelinePublisher: DocumentPipelinePublisher,
  ) {}

  /**
   * 创建文档
   * 流程：生成雪花 ID → 写 Mongo 正文（拿 ObjectId）→ 写 Postgres 元数据
   * 若 Postgres 写入失败，回滚删除已写入的 Mongo 正文，避免脏数据
   */
  async create(dto: CreateDocumentDto, actor: AuthUser) {
    const requestedStatus = dto.status ?? DocumentStatus.Draft;
    // 创建时不允许直接设为 Archived / PendingReview
    if (
      requestedStatus !== DocumentStatus.Draft &&
      requestedStatus !== DocumentStatus.Published
    ) {
      throw new BadRequestException('创建文档仅允许草稿或已发布状态');
    }
    // DOCUMENT_REQUIRE_APPROVAL=true 时必须先草稿，再通过 publish/submit 走审核
    // if (
    //   requestedStatus === DocumentStatus.Published &&
    //   this.reviewService.isRequireApproval()
    // ) {
    //   throw new BadRequestException('开启审核时请先创建草稿，再提交发布/审核');
    // }

    const id = nextSnowflakeId();
    const wordCount = this.countWords(dto.content);
    const status = requestedStatus;
    // 未传 summary 时，从正文截取预览作为 contentSummary
    const contentSummary =
      dto.summary ?? this.buildContentSummary(dto.content);

    // 先写 Mongo，_id 由驱动自动生成 ObjectId
    const contentDoc = await this.contentModel.create({
      documentId: id,
      content: dto.content,
      contentLength: dto.content.length,
      contentSummary,
      version: 1,
      deleted: false,
    });
    // ObjectId 转字符串，存入 Postgres content_id
    const contentId = String(contentDoc._id);

    try {
      const doc = this.em.create(DocumentEntity, {
        id,
        title: dto.title,
        contentId,
        summary: dto.summary,
        categoryId: dto.categoryId,
        teamId: dto.teamId,
        authorId: actor.userId,
        coverImage: dto.coverImage,
        tags: dto.tags,
        status,
        remark: dto.remark,
        isPublic: dto.isPublic ?? false,
        wordCount,
        // 创建即发布时，记录发布时间
        publishTime: status === DocumentStatus.Published ? new Date() : null,
        createBy: actor.userId,
        updateBy: actor.userId,
        deleted: false,
      });

      const saved = await this.em.save(doc);

      // 仅 Published 才建索引。需审时创建即 Published 已在上方拒绝，
      // 能走到这里的 Published 一定是免审；草稿不投 MQ。
      if (status === DocumentStatus.Published) {
        await this.safePublish(saved);
      }

      return { ...saved, content: dto.content };
    } catch (error) {
      // Postgres 失败：物理删除刚写入的 Mongo 正文
      await this.contentModel.deleteOne({ _id: contentDoc._id });
      throw error;
    }
  }

  /**
   * 从正文截取预览摘要
   * 压缩连续空白后截断到 maxLen，超出则追加省略号
   */
  private buildContentSummary(content: string, maxLen = 200): string {
    const trimmed = content.trim().replace(/\s+/g, ' ');
    return trimmed.length <= maxLen
      ? trimmed
      : `${trimmed.slice(0, maxLen)}...`;
  }

  async uploadAndCreateDocument(
    file: Express.Multer.File,
    meta: UploadParseDto = {},
    actor: AuthUser,
  ) {
    // 文件对象 -> 二进制缓冲区 
    if (!file?.buffer?.length) {
      throw new BadRequestException('文件不能为空');
    }

    const originalFilename = decodeUploadFilename(file.originalname);
    console.log(originalFilename);
    const extension = getExtension(originalFilename);

    if (!this.fileParserService.isSupported(extension)) {
      throw new BadRequestException(
        `不支持的文件格式: ${extension}，支持的格式: ${this.fileParserService.supportedList()}`,
      );
    }

    this.logger.log(
      `上传并解析文件：name=${originalFilename}, size=${file.size}, ext=${extension}`,
    );

    let parsedContent: string;
    try {
      // 调用文件解析服务，把原始文件字节解析成文档正文文本。
      parsedContent = await this.fileParserService.parse({
        originalname: originalFilename,
        // `file.buffer` 就是文件在内存里的二进制字节数据
        // `file` 是元信息对象，解析器只认字节。
        // 文件内存里的二进制字节 
        buffer: file.buffer,
        size: file.size,
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`文件解析失败：name=${originalFilename}, error=${message}`);
      throw new BadRequestException(`文件解析失败: ${message}`);
    }

    let fileUrl: string | null = null;
    if (this.rustfs.isEnabled()) {
      try {
        fileUrl = await this.rustfs.uploadBytes(file.buffer, {
          fileName: originalFilename,
          contentType: file.mimetype || 'application/octet-stream',
          prefix: 'documents',
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`原文件上传 RustFS 失败：${message}`);
        throw new BadRequestException(`原文件上传失败: ${message}`);
      }
    } else {
      this.logger.warn('RustFS 未启用，跳过原文件上传');
    }

    const title = titleFromFilename(originalFilename);
    const created = await this.create(
      {
        title,
        content: parsedContent,
        categoryId: meta.categoryId,
        teamId: meta.teamId,
        tags: meta.tags,
        remark: meta.remark,
        isPublic: meta.isPublic,
        status: DocumentStatus.Draft,
      },
      actor,
    );
  }

  /**
   * 统计正文字数（中英混合）
   * - 中日韩汉字：每个字符计 1 字
   * - 英文等拉丁文本：按空白分词，每个单词计 1 字
   */
  private countWords(content: string): number {
    const trimmed = content.trim();
    if (!trimmed) return 0;

    // 匹配所有 CJK 统一汉字（U+4E00–U+9FFF），每个汉字算 1
    const cjk = (trimmed.match(/[\u4e00-\u9fff]/g) ?? []).length;

    // 去掉汉字后，剩余按空白切分为英文单词再计数
    const latin = trimmed
      .replace(/[\u4e00-\u9fff]/g, ' ') // 汉字替换为空格，避免与英文粘连
      .trim()
      .split(/\s+/) // 按连续空白分词
      .filter(Boolean).length; // 去掉空串

    return cjk + latin;
  }

  /** 投递 MQ：RAG 分块向量 + 全文搜索 + KG 建图（失败不回滚文档状态） */
  private async safePublish(doc: DocumentEntity) {
    try {
      await this.pipelinePublisher.afterPublish(doc);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `索引投递失败（不影响文档状态）：documentId=${doc.id}, ${message}`,
      );
    }
  }
  /**
   * 发布文档
   * - 需审核：Draft / Published → PendingReview（不索引）
   * - 免审：Draft / Published / Archived → Published + 索引
  */
  async publish(id: string, actor: AuthUser) {
    this.logger.log(`发布文档：documentId=${id}`);
    // typeorm psql 总管
    const doc = await this.em.findOne(DocumentEntity, {
      where: { id, deleted: false },
    });

    if (!doc) {
      throw new NotFoundException(`Document ${id} not found`);
    }
    // 判断当前用户能不能修改这篇文档
    this.assertWritable(doc, actor);
    
    if (!canPublishFrom(doc.status)) {
      throw new BadRequestException('当前文档状态不允许发布');
    }
    // 文档当前还在审核中，不允许再发布一次
    if (doc.status === DocumentStatus.PendingReview) {
      throw new BadRequestException('文档审核中，请等待审核结果');
    }
    // 审核开关开着时，草稿或已发布的文档点发布 → 
    // 走 submitForReview 进待审队列，不建索引、不上线，等审核员拍板。
    // 
    if (this.reviewService.isRequireApproval()) {
      // 草稿或已发布：进入待审，不建索引；来自 Published 时 submitForReview 内会清旧索引
      if (
        doc.status === DocumentStatus.Draft ||
        doc.status === DocumentStatus.Published
      ) {
        const saved = await this.reviewService.submitForReview(id, actor);
        const content = await this.loadContent(saved.contentId);
        return { ...saved, content };
      }
    }
    
    return this.directPublish(id, actor);
  }
  // 判断当前用户能不能修改这篇文档
  private assertWritable(doc: DocumentEntity, actor: AuthUser) {
    if (!canWriteDocument(doc, actor)) {
      throw new ForbiddenException('无权修改该文档');
    }
  }  

  /**
   * 免审直接发布
   * 也供 DocumentReviewService.approveReview 间接使用（审核通过后 status→Published）
   */
  async directPublish(id: string, actor?: AuthUser) {
    const doc = await this.em.findOne(DocumentEntity, {
      where: { id, deleted: false },
    });

    if (!doc) {
      throw new NotFoundException(`Document ${id} not found`);
    }

    if (
      doc.status !== DocumentStatus.Draft &&
      doc.status !== DocumentStatus.Published &&
      doc.status !== DocumentStatus.Archived &&
      doc.status !== DocumentStatus.PendingReview
    ) {
      throw new BadRequestException('当前文档状态不允许发布');
    }

    doc.status = DocumentStatus.Published;

    doc.publishTime = new Date();
    if (actor?.userId) doc.updateBy = actor.userId;
    
    const saved = await this.em.save(doc);
    const content = await this.loadContent(saved.contentId);
    await this.safePublish(saved);

    this.logger.log(`文档发布成功：documentId=${id}`);
    return { ...saved, content };
  }

  /** 从 Mongo 读取正文（详情 / 发布响应） */
  private async loadContent(contentId: string): Promise<string> {
    const contentDoc = await this.contentModel
      .findOne({ _id: contentId, deleted: false })
      // 让查询结果返回普通的 JavaScript 对象（POJO），跳过把结果包装成 Mongoose Document 实例的过程 。
      // `findOne()` 返回的是`DocumentContentDocument` （Mongoose 文档实例）
      // 只读 场景 
      .lean();
    return contentDoc?.content ?? '';
  }

  
}