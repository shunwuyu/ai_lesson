import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RustfsService } from '../../storage/rustfs.service';
import path from 'path';
import { 
  getExtension, 
  // 清理Markdown内容，移除空行、换行符等 
  cleanMarkdown 
} from './utils/markdown.util';
import { randomUUID } from 'crypto';
// 解压zip文件
import JSZip from 'jszip';

export interface MineruParseInput {
  originalname: string;
  buffer: Buffer;
}
interface BatchCreated {
  batch_id?: string;
  file_urls?: string[];
}

interface ExtractItem {
  file_name?: string;
  // 任务状态（running/success/failed）
  state?: string;
  // 解析产物压缩包下载地址
  full_zip_url?: string;
  // 失败时的错误信息
  err_msg?: string;
  // 进度，已解析页数 / 总页数
  extract_progress?: {
    extracted_pages?: number;
    total_pages?: number;
  };
}

interface MineruEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T;
}

/** MinerU 精准解析单文件上限（文档：200MB） */
const MAX_FILE_BYTES = 200 * 1024 * 1024;
// 这是一个对象，键和值都是字符串
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jp2: 'image/jp2',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

interface BatchResult {
  extract_result?: ExtractItem[];
}

// MinerU 是书生浦语开源文档解析工具，把 PDF / 图片等转 Markdown、JSON，适合 RAG，支持公式表格 OCR 提取。
@Injectable()
export class MineruParser {
  private readonly logger = new Logger(MineruParser.name);
  constructor(
    private readonly config: ConfigService,
    private readonly rustfs: RustfsService,
  ) {}
  async parse(file: MineruParseInput): Promise<string> {
    if (file.buffer.length > MAX_FILE_BYTES) {
      throw new BadRequestException('文件超过 MinerU 限制（200MB）');
    }
    // 申请上传链接 → 
    const zipUrl = await this.submitAndWait(file);
    console.log(zipUrl, '----------|||||zipUrl----------');
    // 下载解析产物压缩包
    const zipBytes = await this.downloadZip(zipUrl);
    console.log(zipBytes, '----------|||||zipBytes----------');
    return this.markdownFromZip(zipBytes);
    // return ""
  }
  // 接收 MinerU 返回的 zip 二进制包，解压取出`full.md`；
  // 提取正文里用到的图片，批量上传到 RustFS
  // 把 md 里本地图片路径替换成 RustFS 外网地址，
  // 最后返回处理好的 Markdown 文本。

  // MinerU 出来的 md 里写的是本地相对图片路径。
  // 先算出每张图相对于 md 文件的路径，看看 md 里有没有这个路径，有就说明这张图被引用了。
  // 把这些图传到 RustFS 拿到外网链接，记好【旧路径→新链接】的对应关系。
  // 一个 `Map`（字典）存：
// key 是原来 md 里的图片相对路径，value 是上传完得到的 RustFS 外网链接。
  // 最后扫一遍全文，把 md 里旧的图片路径换成新地址。
  // 解压 zip → 找出 md 里引用的图片 → 一张张上传 
  // RustFS 拿到外网链接 → 把 md 里原来本地图片路径替换成新链接。
  private async markdownFromZip(zipBytes: Buffer): Promise<string> {
    // 解压zip文件
    // JSZip 是前端库，用来在浏览器 / Node 里读写、生成和解压 zip 压缩包。
    const zip = await JSZip.loadAsync(zipBytes);
    console.log(zip, '--------');
    // 查找 full.md 文件 
    // MinerU 解析后输出的 full.md，是合并全部页面、保留图文表格的完整文档 Markdown，多用于 RAG。
    const mdEntry = Object.values(zip.files).find(
      // `(^|\/)`：开头 或者 斜杠 `/`
      // `full\.md`：匹配 `full.md`（`.`要转义）
      // `$`：结尾
      // `i`：不区分大小写
      // 非目录 
      (entry) => !entry.dir && /(^|\/)full\.md$/i.test(entry.name),
    );
    if (!mdEntry) {
      throw new BadRequestException('MinerU 结果中没有 full.md');
    }
    // 读取 full.md 内容
    // **把这个文件的二进制内容，读成字符串给你**，异步读取
    const markdown = await mdEntry.async('string');
    // `Object.values(obj)`：取出对象所有**值**，放进数组返回，忽略键名。
    const imageEntries = Object.values(zip.files).filter((entry) => {
      // entry 是 zip 里的一个文件条目， entry.dir 是是否是目录， entry.name 是它的文件名。
      if (!isZipImage(entry.name, entry.dir)) return false;
      // 算出图片相对 full.md 的路径，用来匹配正文引用。
      const rel = relativeImagePath(mdEntry.name, entry.name);
      return markdown.includes(rel) || markdown.includes(`./${rel}`);
    });
    // 没有图片就跳过上传，直接返回清洗后的 markdown。
    if (!imageEntries.length) {
      return cleanMarkdown(markdown);
    }

    if (!this.rustfs.isEnabled()) {
      throw new BadRequestException(
        '解析结果包含图片，但 RustFS 未启用，无法替换图片地址',
      );
    }
    // `urlByPath` 是一本对照表
    // 旧图片路径 → RustFS 新链接。
    // 循环把每张图传上去，边传边记。最后重扫 markdown，
    // 把旧路径全换成新链接；替换时按路径从长到短，避免`./` 残留。
    const urlByPath = new Map<string, string>();
    for (const entry of imageEntries) {
      // 原文件路径
      const rel = relativeImagePath(mdEntry.name, entry.name);
      // 异步读取 zip 里这个文件条目，读出 Node.js 的 Buffer 二进制数据，用来上传图片。
      const bytes = await entry.async('nodebuffer');
      const ext = getExtension(entry.name);
      // 上传图片到 RustFS
      const url = await this.rustfs.uploadBytes(bytes, {
        // 上传到 RustFS 时，文件名是相对于 `document-images` 目录的
        fileName: path.posix.basename(entry.name),
        contentType: IMAGE_CONTENT_TYPES[ext] ?? 'application/octet-stream',
        prefix: 'document-images',
      });
      urlByPath.set(rel, url);
    }

    this.logger.log(`MinerU 图片已上传 RustFS: count=${urlByPath.size}`);
    return cleanMarkdown(rewriteImageUrls(markdown, urlByPath));
  }

  private async downloadZip(zipUrl: string): Promise<Buffer> {
    // 下载解析产物压缩包
    const response = await fetch(zipUrl, {
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw new BadRequestException(
        `下载 MinerU 解析结果失败（${response.status}）`,
      );
    }
    // 把 HTTP 响应体（二进制）读进内存，转成 Node 的`Buffer`
    // `Buffer.from(...)` ：把`ArrayBuffer` 包装成 Node 的`Buffer`
    // **ArrayBuffer 就是单纯一块二进制内存，不能直接读写；是底层存储。**
    // Uint8Array / Buffer 是建立在它之上的视图，用来读写里面的字节。
    // <Buffer 68 65 6c 6c 6f 20 6d 69 6e 65 72 75>
    // 底层原始内存块
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) {
      throw new BadRequestException('MinerU 解析结果压缩包为空');
    }
    this.logger.log(`MinerU 结果已下载: bytes=${bytes.length}`);
    // 返回 二进制 buffer
    return bytes;
  }
  private async submitAndWait(file: MineruParseInput): Promise<string> {
    const token = this.token();
    const base = this.baseUrl();
    // 路径里**最后的文件名 / 目录名**
    // path.basename() 在不同系统表现不一样  强制按 Linux/Mac 的规则来取
    // 浏览器在 Windows 上传文件，originalname 是 C:\folder\report.pdf
    // mac 上上传文件，originalname 是 /folder/folder/report.pdf
    // indows 同时支持 `/` 和 `\`；Linux 只认 `/`。
    const fileName = path.posix.basename(file.originalname) || `file.${getExtension(file.originalname)}`;
    console.log(fileName, "fileName");
    const extension = getExtension(fileName);
    console.log(extension, "extension");
    const dataId = randomUUID();
    // 提交预签名 URL请求
    const created = await this.requestJson<BatchCreated>(
      // 申请上传链接 + 创建解析批次 batch  批次
      `${base}/api/v4/file-urls/batch`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          files: [
            {
              // 文件名
              name: fileName,
              // 数据ID，用于关联解析结果
              data_id: dataId,
              // 是否开启OCR识别
              // **Optical Character Recognition**
              // 把图片、扫描件里的文字，识别提取成可复制的文本。
              is_ocr: isImageExtension(extension),
            },
          ],
          // 模型版本
          // 二选一：`pipeline` 传统分步识别，`vlm` 视觉大模型端到端解析。
          model_version: this.config.get<string>('MINERU_MODEL_VERSION', 'vlm'),
          // 是否开启公式识别
          // **Mathematic**
          // 识别数学公式，提取出公式中的变量、函数、常量等。
          enable_formula: this.boolConfig('MINERU_ENABLE_FORMULA', true),
          // 是否开启表格识别
          // **Table**
          // 识别表格，提取出表格中的数据。
          enable_table: this.boolConfig('MINERU_ENABLE_TABLE', true),
          language: this.config.get<string>('MINERU_LANGUAGE', 'ch'),
        }),
      },
    );
    // MinerU 给这一组文件生成的**批次唯一标识**。
    const batchId = created.batch_id;
    // MinerU 返回给你的**预签名上传地址**。
    const uploadUrl = created.file_urls?.[0];
    if (!batchId || !uploadUrl) {
      throw new BadRequestException('MinerU 未返回上传链接');
    }

    this.logger.log(`MinerU 已申请上传: batch=${batchId}, name=${fileName}`);
    // 上传文件到 MinerU 服务器
    await this.uploadFile(uploadUrl, file.buffer);
    // 上传只是把文件交过去，解析在它那边排队异步跑，你拿不到即时结果，
    // 只能反复问「好了没」，等到 done 才给你压缩包地址。
    // 它把文件丢进任务队列异步跑，HTTP 接口没法干等几分钟，
    // 只能先回 batch_id 让你自己轮询。
    const interval = this.numberConfig('MINERU_POLL_INTERVAL_MS', 3000);
    const timeout = this.numberConfig('MINERU_POLL_TIMEOUT_MS', 600_000);
    const deadline = Date.now() + timeout;
    let lastState = '';

    while (Date.now() < deadline) {
      let items: ExtractItem[] = [];
      try {
        // 带上 batch_id 轮询解析结果
        // 如果还在处理中， 接口会正常返回（`code:0` ） 
        // 只是当前项还没有`full_zip_url`
        const result = await this.requestJson<BatchResult>(
          `${base}/api/v4/extract-results/batch/${batchId}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        items = result.extract_result ?? [];
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`MinerU 轮询失败，稍后重试: ${message}`);
      }

      const item = items[0];
      const state = item?.state ?? 'waiting';
      // 状态切换时打印日志
      if (state !== lastState) {
        const progress = item?.extract_progress;
        const pages =
          progress?.total_pages != null
            ? ` ${progress.extracted_pages ?? 0}/${progress.total_pages}`
            : '';
        this.logger.log(`MinerU 解析状态: batch=${batchId}, state=${state}${pages}`);
        lastState = state;
      }
      // 解析完成，返回压缩包地址
      if (item?.state === 'done') {
        if (!item.full_zip_url) {
          throw new BadRequestException('MinerU 解析完成但未返回结果压缩包');
        }
        return item.full_zip_url;
      }
      if (item?.state === 'failed') {
        throw new BadRequestException(
          `MinerU 解析失败: ${item.err_msg || '未知错误'}`,
        );
      }
      // 等待下一次轮询
      // 每次轮询间隔 3 秒
      await sleep(interval);
    }
    throw new BadRequestException(
      `MinerU 解析超时（${Math.round(timeout / 1000)}s），请稍后重试`,
    );
  }

  private numberConfig(key: string, fallback: number): number {
    const raw = this.config.get<string | number>(key);
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  /** 官方要求上传时不要带 Content-Type，否则签名链接可能拒绝 */
  private async uploadFile(uploadUrl: string, bytes: Buffer): Promise<void> {
    // - `PUT /resource/key` —— 资源地址已知，客户端把内容整体写进去（创建或覆盖），幂等
    // - `POST /collection` —— 地址未知，由服务端分配 ID 后才返回新资源位置
    const response = await fetch(uploadUrl, {
      method: 'PUT',
      // unint8Array 是 8 位无符号整型数组，用来存放原始二进制字节数据，常用于文件、Blob 流转。
      // 直接发原始二进制流
      body: new Uint8Array(bytes),
      // 绑定中止信号 可随时取消请求、终止网络传输
      // `120_000` 里的 `_` 是 JS 的**数字分隔符**，只是语法糖，
      // 方便阅读，数值等于 120000（12 万毫秒 = 120 秒），运行时会忽略下划线。
      // 超时时间 120 秒，超过时间未完成上传，自动取消请求。
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      // 上传失败，返回错误信息
      const detail = await response.text().catch(() => '');
      // 截取前 180 个字符，避免返回信息过长
      throw new BadRequestException(
        `MinerU 文件上传失败（${response.status}）${detail.slice(0, 180)}`,
      );
    }
  }

  private async requestJson<T>(url: string, init: RequestInit): Promise<T> {
    console.log(url, '---------url----------------')
    const response = await fetch(url, {
      ...init,
      // 停止
      signal: init.signal ?? AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    console.log(text, "text-------------------");
    let body: MineruEnvelope<T> | null = null;
    try {
      body = text ? (JSON.parse(text) as MineruEnvelope<T>) : null;
    } catch(err) {
      body = null;
      console.log(err, '////eeeeeee///')
    }

    if (!response.ok || !body || body.code !== 0 || body.data == null) {
      const reason = body?.msg || text.slice(0, 180) || response.statusText;
      throw new BadRequestException(
        `MinerU 接口失败（${response.status}）: ${reason}`,
      );
    }
    console.log(body.data, "/////////")
    return body.data;
  }
  private token(): string {
    const token = this.config.get<string>('MINERU_API_TOKEN')?.trim();
    if (!token) {
      throw new BadRequestException('未配置 MINERU_API_TOKEN，无法解析文件');
    }
    return token;
  }
  private baseUrl(): string {
    return (
      this.config.get<string>('MINERU_API_BASE') || 'https://mineru.net'
    ).replace(/\/$/, '');
  }
  private boolConfig(key: string, fallback: boolean): boolean {
    const raw = this.config.get<string | boolean>(key);
    if (raw == null || raw === '') return fallback;
    if (typeof raw === 'boolean') return raw;
    return raw.toLowerCase() !== 'false';
  }
}

function isImageExtension(extension: string): boolean {
  // 只检查对象 自身 的属性，不受原型链影响
  return Object.prototype.hasOwnProperty.call(IMAGE_CONTENT_TYPES, extension);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isZipImage(name: string, dir: boolean): boolean {
  if (dir) return false;
  // \\：在正则里，反斜杠是转义字符，所以要用两个反斜杠 \\ 来表示“一个真实的反斜杠”
  // windows \ 统一为linux 
  // 转为 /
  const normalized = name.replace(/\\/g, '/');
  // 过滤 macOS 特殊文件
  if (normalized.includes('__MACOSX/') || normalized.endsWith('.DS_Store')) {
    return false;
  }
  // `(^|\/)`：字符串开头 或者 `/`
  // `images\/`：字面 `images/`
  // `[^/]+`：一串**不是斜杠**的字符（文件名）
  // `$`：末尾
  // `i`：大小写不敏感
  if (!/(^|\/)images\/[^/]+$/i.test(normalized)) return false;
  return isImageExtension(getExtension(normalized));
}

/** 相对 full.md 所在目录的路径，与 Markdown 里的 `images/...` 对齐 */
// mdEntryName是 full.md 文件的路径， imageEntryName是图片文件的路径
function relativeImagePath(mdEntryName: string, imageEntryName: string): string {
  const mdPath = mdEntryName.replace(/\\/g, '/');
  const imagePath = imageEntryName.replace(/\\/g, '/');
  // mdPath 的目录
  const mdDir = path.posix.dirname(mdPath);
  // 计算图片相对于 md 文件的路径
  const rel = path.posix.relative(mdDir === '.' ? '' : mdDir, imagePath);
  if (rel && !rel.startsWith('..')) return rel;
  const idx = imagePath.toLowerCase().lastIndexOf('images/');
  return idx >= 0 ? imagePath.slice(idx) : path.posix.basename(imagePath);
}

/** 把 Markdown / HTML 中的 `images/xxx` 换成 RustFS 地址 */
export function rewriteImageUrls(
  markdown: string,
  urlByPath: Map<string, string>,
): string {
  const replacements: Array<[string, string]> = [];
  // 遍历所有图片路径
  for (const [rel, url] of urlByPath) {
    // 把路径里的反斜杠替换为正斜杠，去掉开头的 `./`
    const normalized = rel.replace(/\\/g, '/').replace(/^\.\//, '');
    // 为同一张图登记两种写法 替换时就能同时覆盖 Markdown 里的两种引用格式
    // ./images/a.png images/a.png
    replacements.push([`./${normalized}`, url], [normalized, url]);
  }
  // `images/a.png` 是`./images/a.png` 的子串。
  // 如果先替换短的，md 里的`./images/a.png` 会变成`
  // ./http://fs/xxx.png` ，多出一个`./` ，链接就废了；
  replacements.sort((a, b) => b[0].length - a[0].length);

  let result = markdown;
  for (const [from, url] of replacements) {
    if (result.includes(from)) {
      // 替换 Markdown 里的图片路径 根据 from 替换为 url
      result = result.split(from).join(url);
    }
  }
  return result;
}