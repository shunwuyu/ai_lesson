/**
 * 文档状态与流转规则
 *
 * 状态值与 kh_document.status 一致：
 * - 0 Draft：草稿，不可被检索
 * - 1 Published：已发布，写入 RAG / Search / KG 索引
 * - 2 Archived：已归档，清索引、保留正文
 * - 3 PendingReview：待审核，不进索引，审核通过后才发布
 *
 * 是否走审核由环境变量 DOCUMENT_REQUIRE_APPROVAL 控制（见 DocumentReviewService）。
 */
export enum DocumentStatus {
  /** 草稿 */
  Draft = 0,
  /** 已发布 */
  Published = 1,
  /** 已归档 */
  Archived = 2,
  /** 待审核（提交发布后、审核完成前） */
  PendingReview = 3,
}