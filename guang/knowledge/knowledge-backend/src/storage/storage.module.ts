import { Global, Module } from '@nestjs/common';
import { RustfsService } from './rustfs.service';
// RustFS 是用 Rust 开发的开源分布式对象存储，兼容 S3 接口，
// 定位是 MinIO 的替代品，适合存放文件、图片这类非结构化数据
// 把这个模块标记为全局模块
// **别的模块不用在 imports 里引入 StorageModule，就能直接注入 RustfsService**。
@Global()
@Module({
  providers: [RustfsService],
  exports: [RustfsService],
})
export class StorageModule {}