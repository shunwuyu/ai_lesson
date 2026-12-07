import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  Injectable,
  Logger,
  // 模块初始化时调用，用于连接 RustFS 服务
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
// 获取文件扩展名
import { extname } from 'path';

export interface UploadBytesOptions {
  fileName: string;
  contentType: string;
  /** 对象 key 前缀，默认 documents */
  prefix?: string;
}

/** RustFS 文件存储（S3 兼容）
 * 可替代 MinIO，适合 AI 文件存储
 * S3 是亚马逊推出的对象存储服务规范，一套通用的上传下载 API 标准
  S3 是 AWS 定义的对象存储接口标准，以桶 (Bucket)、对象 
  (Object) 为模型，提供上传、下载、列举、签名等 REST 接口，已成行业通用规范。
  对象存储：把文件当成独立对象存，带唯一 key 和元数据，不分硬盘目录，适合海量文件、静态资源。
*/
@Injectable()
export class RustfsService implements OnModuleInit {
  private readonly logger = new Logger(RustfsService.name);
  private client: S3Client | null = null;
  private enabled = false;
  private bucket = '';
  private publicBaseUrl = '';

  constructor(private readonly config: ConfigService) {
    
  }

  onModuleInit() {
    this.enabled =
      this.config.get<string>('RUSTFS_ENABLED', 'true').toLowerCase() !==
      'false';

    if (!this.enabled) {
      this.logger.warn('RustFS 已禁用（RUSTFS_ENABLED=false），文件上传将跳过');
      return;
    }

    const endpoint = this.config.get<string>(
      'RUSTFS_ENDPOINT',
      'http://localhost:9000',
    );
    const accessKey = this.config.get<string>('RUSTFS_ACCESS_KEY', 'rustfsadmin');
    const secretKey = this.config.get<string>(
      'RUSTFS_SECRET_KEY',
      'rustfsadmin',
    );
    const region = this.config.get<string>('RUSTFS_REGION', 'us-east-1');
    this.bucket = this.config.get<string>('RUSTFS_BUCKET', 'knowledge-hub');
    this.publicBaseUrl = (
      this.config.get<string>('RUSTFS_PUBLIC_URL') || endpoint
    ).replace(/\/$/, '');

    this.client = new S3Client({
      endpoint,
      region,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey,
      },
      forcePathStyle: true,
    });

    this.logger.log(
      `RustFS 已配置: endpoint=${endpoint}, bucket=${this.bucket}, public=${this.publicBaseUrl}`,
    );
    // 不等它执行完，失败单独用 `.catch` 接住，不等待结果。
    void this.ensureBucket().catch((err) => {
      this.logger.warn(
        `RustFS 初始化 bucket 失败（首次上传时会重试）: ${err instanceof Error ? err.message : err}`,
      );
    });
  }

  isEnabled(): boolean {
    return this.enabled && this.client != null;
  }

  /** 上传字节，返回可访问 URL：{publicBase}/{bucket}/{key} */
  async uploadBytes(
    // Uint8Array通用字节数组，只有基础能力
    // Buffer Uint8Array 的加强版 多了很多方便处理二进制的工具方法 比如 toString
    bytes: Buffer | Uint8Array,
    options: UploadBytesOptions,
  ): Promise<string> {
    if (!this.isEnabled() || !this.client) {
      throw new ServiceUnavailableException(
        'RustFS 未启用或未配置，无法上传文件',
      );
    }

    await this.ensureBucket();
    // 匹配字符串开头或结尾连续的斜杠，用来去掉首尾斜杠。
    const prefix = (options.prefix ?? 'documents').replace(/^\/+|\/+$/g, '');
    const ext = extname(options.fileName) || guessExt(options.contentType);
    // 
    const safeBase = sanitizeBaseName(options.fileName);
    // 前缀 日期 文件名 随机数 扩展名
    const key = `${prefix}/${formatDatePath()}/${safeBase}-${randomUUID()}${ext}`;
    // 果 `bytes` 已经是 Buffer 就直接用，否则转成 Buffer。Uint8Array
    const body = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    // 上传文件到 RustFS 
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: options.contentType,
        ContentLength: body.length,
      }),
    );
    // 先获得URL, 再上传， 因为要等待
    const url = `${this.publicBaseUrl}/${this.bucket}/${key}`;
    this.logger.log(
      `RustFS 上传成功: key=${key}, size=${body.length}, url=${url}`,
    );
    return url;
  }

  private async ensureBucket(): Promise<void> {
    // 确保 client 已初始化
    if (!this.client) return;

    try {
      // 检查 bucket 是否存在，权限是否正常，不返回对象数据

      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return;
    } catch {
      // bucket 不存在则创建

    }

    try {
      // 创建 bucket
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`RustFS bucket 已创建: ${this.bucket}`);
    } catch (err) {
      // 并发创建时可能已存在
      const message = err instanceof Error ? err.message : String(err);
      if (!/BucketAlreadyOwnedByYou|BucketAlreadyExists|already exists/i.test(message)) {
        throw err;
      }
    }
  }
}

function formatDatePath(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}
// **清洗、规范化、净化**
function sanitizeBaseName(fileName: string): string {
  // 移除文件扩展名
  // 兜底值 file
  const base = fileName.replace(/\.[^.]+$/, '') || 'file';
  // 移除特殊字符，保留字母数字下划线中划线点
  // 截取前64个字符 ^ 取反 
  // `\w`：字母、数字、下划线
  // `\u4e00-\u9fff`：中文字符范围

  return base
    .replace(/[^\w\u4e00-\u9fff.-]+/g, '_')
    // 截取前64个字符
    .slice(0, 64);
}

function guessExt(contentType: string): string {
  switch (contentType) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'application/pdf':
      return '.pdf';
    default:
      return '';
  }
}
