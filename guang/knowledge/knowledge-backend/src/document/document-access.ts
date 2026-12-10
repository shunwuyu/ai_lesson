import type { DocumentEntity } from './entities/document.entity';
import type { AuthUser } from '../auth/auth-user.interface';
import { RoleCode } from '../common/constants/roles';

export function canWriteDocument(
  doc: Pick<DocumentEntity, 'authorId'>,
  user: AuthUser,
): boolean {
  // 管理员可以操作所有文档
  if (user.roles?.includes(RoleCode.ADMIN)) return true;
  // 普通用户只能操作自己写的文档  
  // 状态变 PendingReview（待审） reviews/tasks/:id/approve 
  return Boolean(doc.authorId && doc.authorId === user.userId);
}