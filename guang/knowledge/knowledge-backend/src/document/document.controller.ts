import { Controller, Post, UseInterceptors, Body, UploadedFile, BadRequestException, Put, Param } from '@nestjs/common';
import { DocumentService } from './document.service';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import { PermissionCode } from '../common/constants/permissions';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { UploadParseDto } from './dto/upload-parse.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleCode } from 'src/common/constants/roles';
import { ReviewDecisionDto } from './dto/review.dto';
import { DocumentReviewService } from './document-review.service';



@Controller('documents')
export class DocumentController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly reviewService: DocumentReviewService,
  ) {}

  @Post('upload/parse') 
  @RequirePermission(PermissionCode.documentCreate)
  // 拦截器是干活的工具，装饰器是贴在接口上的标签，
  @UseInterceptors(
    // eInterceptor 是 Nest 内置拦截器，用来接收单个上传文件，解析文件并挂载到请求对象上。
    FileInterceptor('file', {
      // 限制文件大小为 200MB
      limits: { fileSize: 200 * 1024 * 1024 },
    }),
  )
  uploadAndParse(
    // npm i multer
    // npm i -D @types/multer
    // 解析表单里的文件字段
    @UploadedFile() file: Express.Multer.File,
    @Body() meta: UploadParseDto,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('请上传文件（form-data 字段名: file）');
    }
    console.log(meta, '/////meta////');
    // return {
    //   message:'解析成功'
    // };
    return this.documentService.uploadAndCreateDocument(file, meta, user);
  }

  /** 发布文档（需审核时进入待审；免审则直接发布并投递 MQ） */
  // 发布是整体状态切换，PUT 表示资源状态被完整替换。
  @Put(':id/publish')
  @RequirePermission(PermissionCode.documentEdit)
  publish(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    // console.log(id, user);
    return this.documentService.publish(id, user);
  }

  /** 审核通过 → 文档 Published + 重建索引 */
  @Post('reviews/tasks/:taskId/approve')
  @Roles(RoleCode.REVIEWER, RoleCode.ADMIN)
  @RequirePermission(PermissionCode.documentReview)
  approveReview(
    @Param('taskId') taskId: string,
    @Body() dto: ReviewDecisionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.reviewService.approveReview(
      taskId,
      user.userId,
      user.realName ?? user.username,
      dto.reviewComment,
    );
  }
}
