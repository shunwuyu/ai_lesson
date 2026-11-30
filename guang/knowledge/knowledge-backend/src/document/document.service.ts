import { Injectable, BadRequestException, 
  // 日志记录器
  Logger 
} from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.interface';
import { UploadParseDto } from './dto/upload-parse.dto';
import {
  decodeUploadFilename,
  getExtension
} from './parser/utils/markdown.util';
import { FileParserService } from './parser/file-parser.service';

@Injectable()
export class DocumentService {
  // 日志记录器
  // `DocumentService.name` 拿到类名字符串 `DocumentService`，传给日志器，用来标记这条日志是这个服务输出的，方便排查。
  private readonly logger = new Logger(DocumentService.name);
  constructor(private readonly fileParserService: FileParserService) {}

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
      parsedContent = await this.fileParserService.parse({
        originalname: originalFilename,
        // `file.buffer` 就是文件在内存里的二进制字节数据
        buffer: file.buffer,
        size: file.size,
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`文件解析失败：name=${originalFilename}, error=${message}`);
      throw new BadRequestException(`文件解析失败: ${message}`);
    }
  }
}
