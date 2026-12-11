import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, IsNull } from 'typeorm';
import { nextSnowflakeId } from '../common/snowflake-id';
// 发消息的小哥 流水线 发布者
import { DocumentPipelinePublisher } from '../mq/document-pipeline.publisher';
import { canSubmitReview, DocumentStatus } from './document-status';
import { DocumentEntity } from './entities/document.entity';
import {
  DocumentReviewEntity,
  ReviewResult,
} from './entities/document-review.entity';
// import { QueryReviewTasksDto } from './dto/review.dto';
import { AuthUser } from '../auth/auth-user.interface';
import { canWriteDocument } from './document-access';

/**
 * 文档发布审核服务
 *
 * 与 kh_document_review 表对应：每次 submit 插入一条记录，approve/reject 回填结果。
 * 开关：环境变量 DOCUMENT_REQUIRE_APPROVAL（默认 true；false 时 publish 跳过本服务直接发布）。
 */
@Injectable()
export class DocumentReviewService {
  private readonly logger = new Logger(DocumentReviewService.name);

  constructor(
    @InjectEntityManager()
    private readonly em: EntityManager,
    private readonly pipelinePublisher: DocumentPipelinePublisher,
    private readonly config: ConfigService,
  ) {}

  /** 是否开启发布审核（默认 true，DOCUMENT_REQUIRE_APPROVAL=false 时免审） */
  isRequireApproval(): boolean {
    return (
      this.config.get<string>('DOCUMENT_REQUIRE_APPROVAL', 'true') !== 'false'
    );
  }

  /**
   * 提交审核：Draft / Published → PendingReview
   * 若来自 Published，先清索引（审核期间不可检索）
   */
  async submitForReview(
    documentId: string,
    actor?: AuthUser,
  ): Promise<DocumentEntity> {
    const doc = await this.findDocumentOrThrow(documentId);
    if (actor && !canWriteDocument(doc, actor)) {
      throw new ForbiddenException('无权提交该文档审核');
    }

    if (!canSubmitReview(doc.status)) {
      throw new BadRequestException('只有草稿或已发布状态的文档才能提交审核');
    }
    // 检查是否已提交待审任务
    const pending = await this.em.findOne(DocumentReviewEntity, {
      // IsNull 为空
      where: { documentId, reviewResult: IsNull() },
    });
    // 同一文档同时只能有一条待审记录
    if (pending) {
      throw new BadRequestException('该文档已有待审核任务');
    }

    const beforeStatus = doc.status;
    // 写入审核流水；review_result 留空表示待审
    const review = this.em.create(DocumentReviewEntity, {
      id: nextSnowflakeId(),
      documentId,
      beforeStatus,
    });
    await this.em.save(review);

    doc.status = DocumentStatus.PendingReview;
    if (actor?.userId) doc.updateBy = actor.userId;
    const saved = await this.em.save(doc);
    // 若来自 Published，先清索引（审核期间不可检索）
    // 调 safeUnpublish 投 MQ，让 pipeline 清掉该文档在 
    // ES 里的分块/文档索引、Neo4j 里的图谱节点关系等检索侧数据。
    // PG 元数据和 Mongo 正文都不动，状态转为待审——目的是审核期间这篇文档不再被搜到。
    if (beforeStatus === DocumentStatus.Published) {
      // await this.safeUnpublish(documentId);
    }

    this.logger.log(
      `文档已提交审核：documentId=${documentId}, reviewId=${review.id}, beforeStatus=${beforeStatus}`,
    );
    return saved;
  }

  /** 审核通过 → Published + 重建索引 */
  async approveReview(
    reviewId: string,
    reviewerId: string,
    reviewerName: string,
    reviewComment?: string,
  ): Promise<DocumentEntity> {
    // 检查待审记录是否存在
    const review = await this.findPendingReviewOrThrow(reviewId);
    // 审核通过
    review.reviewResult = ReviewResult.Approved;
    // 审核人信息
    review.reviewerId = reviewerId;
    // 审核人姓名
    review.reviewerName = reviewerName;
    // 审核意见
    review.reviewComment = reviewComment ?? null;
    // 审核时间
    review.reviewedAt = new Date();
    await this.em.save(review);
    // 跟新文档
    const doc = await this.findDocumentOrThrow(review.documentId);
    // 文档状态转为已发布
    doc.status = DocumentStatus.Published;
    // 发布时间
    doc.publishTime = new Date();
    // 保存文档
    const saved = await this.em.save(doc);
    // 发布成功后通过 MQ 投递索引构建任务（ES 全文 + 向量 + Neo4j 图谱）
    await this.safePublish(saved);

    this.logger.log(`审核通过：reviewId=${reviewId}, documentId=${doc.id}`);
    return saved;
  }

  /** 审核驳回 → Draft */
  async rejectReview(
    reviewId: string,
    reviewComment: string,
    reviewerId: string,
    reviewerName: string,
  ): Promise<DocumentEntity> {
    if (!reviewComment?.trim()) {
      throw new BadRequestException('驳回意见不能为空');
    }

    const review = await this.findPendingReviewOrThrow(reviewId);

    review.reviewResult = ReviewResult.Rejected;
    review.reviewerId = reviewerId;
    review.reviewerName = reviewerName;
    review.reviewComment = reviewComment.trim();
    review.reviewedAt = new Date();
    await this.em.save(review);

    const doc = await this.findDocumentOrThrow(review.documentId);
    doc.status = DocumentStatus.Draft;
    const saved = await this.em.save(doc);

    this.logger.log(`审核驳回：reviewId=${reviewId}, documentId=${doc.id}`);
    return saved;
  }

  /** 待办 / 已通过 / 已驳回 列表 */
  // async listTasks(query: QueryReviewTasksDto) {
  //   const page = query.page ?? 1;
  //   const pageSize = query.pageSize ?? 20;
  //   const qb = this.em.createQueryBuilder(DocumentReviewEntity, 'r');

  //   if (query.status === 'pending' || !query.status) {
  //     qb.andWhere('r.review_result IS NULL');
  //   } else if (query.status === 'approved') {
  //     qb.andWhere('r.review_result = :result', {
  //       result: ReviewResult.Approved,
  //     });
  //   } else if (query.status === 'rejected') {
  //     qb.andWhere('r.review_result = :result', {
  //       result: ReviewResult.Rejected,
  //     });
  //   }

  //   qb.orderBy('r.created_at', 'DESC')
  //     .skip((page - 1) * pageSize)
  //     .take(pageSize);

  //   const [items, total] = await qb.getManyAndCount();
  //   return { items, total, page, pageSize };
  // }

  async getPendingCount(): Promise<number> {
    return this.em.count(DocumentReviewEntity, {
      where: { reviewResult: IsNull() },
    });
  }

  /** 该文档当前待审任务（无则 null） */
  async getCurrentReview(documentId: string) {
    return this.em.findOne(DocumentReviewEntity, {
      where: { documentId, reviewResult: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  /** 该文档全部审核记录（含已通过、已驳回） */
  async getReviewHistory(documentId: string) {
    return this.em.find(DocumentReviewEntity, {
      where: { documentId },
      order: { createdAt: 'DESC' },
    });
  }

  private async findPendingReviewOrThrow(reviewId: string) {
    const review = await this.em.findOne(DocumentReviewEntity, {
      where: { id: reviewId },
    });
    if (!review) {
      throw new NotFoundException(`Review ${reviewId} not found`);
    }
    if (review.reviewResult != null) {
      throw new BadRequestException('该审核任务已处理');
    }
    return review;
  }

  private async findDocumentOrThrow(id: string) {
    const doc = await this.em.findOne(DocumentEntity, {
      where: { id, deleted: false },
    });
    if (!doc) {
      throw new NotFoundException(`Document ${id} not found`);
    }
    return doc;
  }

  private async safePublish(doc: DocumentEntity) {
    try {
      // 发消息小哥 
      // 发布或下架文档时，把文档 ID 往队列里一扔就完事，后面建索引、清索引的活儿由 pipeline 那边慢慢干，不用等
      await this.pipelinePublisher.afterPublish(doc);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `审核通过后索引投递失败：documentId=${doc.id}, ${message}`,
      );
    }
  }

  // private async safeUnpublish(documentId: string) {
  //   try {
  //     await this.pipelinePublisher.afterUnpublish(documentId);
  //   } catch (error) {
  //     const message = error instanceof Error ? error.message : String(error);
  //     this.logger.warn(
  //       `提交审核后索引清理失败：documentId=${documentId}, ${message}`,
  //     );
  //   }
  // }
}
