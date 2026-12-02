import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { getExtension } from './utils/markdown.util';
import { MineruParser } from './mineru.parser';
import { parsePlainText } from './parsers/plain-text.parser';

// MinerU 是开源文档解析工具，用来把 PDF、图片、Office 文档高质量转成 Markdown。
const MINERU_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'jp2',
  'webp',
  'gif',
  'bmp',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
]);

/** txt / md 本地直读，不走 MinerU */
const LOCAL_TEXT_EXTENSIONS = new Set(['txt', 'md']);

const SUPPORTED_EXTENSIONS = new Set([
  ...MINERU_EXTENSIONS,
  ...LOCAL_TEXT_EXTENSIONS,
]);

export interface ParseInput {
  originalname: string;
  buffer: Buffer;
  size?: number;
}

@Injectable()
export class FileParserService {
  private readonly logger = new Logger(FileParserService.name);
  constructor(private readonly mineru: MineruParser) {}
  /** 是否为已支持的扩展名（大小写不敏感） */
  isSupported(extension: string): boolean {
    return SUPPORTED_EXTENSIONS.has(extension?.toLowerCase());
  }
  /** 逗号分隔的支持格式列表，用于错误提示 */
  supportedList(): string {
    return [...SUPPORTED_EXTENSIONS].join(', ');
  }

  async parse(
    file: ParseInput
  ): Promise<string> {
    const extension = getExtension(file.originalname);
    if (!this.isSupported(extension)) {
      throw new BadRequestException(
        `不支持的文件格式: ${extension || '(无扩展名)'}，支持的格式: ${this.supportedList()}`,
      );
    }

    if (!file.buffer?.length) {
      throw new BadRequestException('文件内容为空，无法解析');
    }

    const start = Date.now();
    // 开源的文档解析引擎(S3 的预签名URL)  文档解析为
    // 适合 RAG / 大模型使用的 Markdown、JSON 结构化内容，支持公式、表格识别与 OCR
    // 申请上传链接 → 
    // PUT 上传到 MinerU 云端 → 
    // 轮询 batch 直到 done → 
    // 下载结果 zip → 
    // 解出 full.md → 
    // 图片转存 RustFS 并改写链接 → 
    // 清洗后返回。
    const result = MINERU_EXTENSIONS.has(extension)
      ? await this.mineru.parse(file)
      : parsePlainText(file.buffer);
    console.log(result, '------parse------');

    // const elapsed = Date.now() - start;
    // this.logger.log(
    //   `文件解析完成: name=${file.originalname}, format=${extension}, chars=${result.length}, elapsed=${elapsed}ms`,
    // );

    // if (!result?.trim()) {
    //   throw new BadRequestException(
    //     '文件解析结果为空，请确认文件包含可提取的文本内容',
    //   );
    // }

    // return result;
    return "--------"
  }
}