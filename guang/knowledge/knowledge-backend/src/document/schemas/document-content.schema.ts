// 不管。TypeORM 只管关系库，Mongo 归 Mongoose。
// Object Document Mapper （对象文档映射）。
// Mongoose 是 MongoDB 的 ODM：它用 Schema 
// 把文档结构定义清楚，再封装成 Model，
// 让你像操作对象一样增删改查。
import { 
  // **字段**，可以配置类型、默认值、是否必填、索引等
  Prop, 
  // 类装饰器，标记这个类是 Mongoose 的 Schema 类
  Schema, 
  // 工具类， 带装饰器的类自动生成原生 Mongoose Schema
  SchemaFactory 
} from '@nestjs/mongoose';
import { 
  // Hydrated 水和， 已融化 文档实例，包含所有字段和方法
  HydratedDocument, 
  // 类型定义，如 ObjectId、Date 等
  Types 
} from 'mongoose';
// 代表从 Mongoose 查询得到、挂载了实例方法的 `DocumentContent` 文档实例。
export type DocumentContentDocument = HydratedDocument<DocumentContent>;

/**
 * 文档正文（MongoDB）
 * **定义字段、类型、注释**，是 Nest + Mongoose 的装饰器载体；
 * 与 Postgres kh_document 一对一：_id ↔ content_id，documentId ↔ id
 */
@Schema({
  collection: 'document_content',
  timestamps: true,
  versionKey: false,
})
export class DocumentContent {
  /** ObjectId，对应 kh_document.content_id */
  // 默认使用 `_id` 作为主键字段 mongodb生成
  _id: Types.ObjectId;

  /** 关联的文档元数据 ID（kh_document.id） 
   * 雪花ID 和psql 共享
  */
  @Prop({ type: String, required: true, index: true })
  documentId: string;

  /** Markdown 正文 */
  @Prop({ type: String, required: true, default: '' })
  content: string;

  /** 正文字符数 */
  @Prop({ type: Number, default: 0 })
  contentLength: number;

  /** 正文摘要 / 预览 */
  @Prop({ type: String, default: '' })
  contentSummary: string;

  /** 版本号 */
  @Prop({ type: Number, default: 1 })
  version: number;

  /** 逻辑删除 */
  @Prop({ type: Boolean, default: false })
  deleted: boolean;
}
// 生成给 Mongoose 使用的集合结构定义。
export const DocumentContentSchema =
  SchemaFactory.createForClass(DocumentContent);