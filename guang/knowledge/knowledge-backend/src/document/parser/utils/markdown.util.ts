/**
 * 浏览器上传文件时，文件名容易被按 latin1 编码乱码，这个函数尝试把它转成 utf8。
 * 果转出来有乱码符号（�）或者转换报错，就直接用原来的文件名，不强行改。
 */
export function decodeUploadFilename(filename?: string | null): string {
  if (!filename) return '';
  try {
    const decoded = Buffer.from(filename, 'latin1').toString('utf8');
    // 解码失败会出现替换字符，此时保留原值
    if (decoded.includes('\uFFFD')) return filename;
    return decoded;
  } catch {
    return filename;
  }
}


/** 取文件扩展名（小写，不含点）；无扩展名时返回空串 */
export function getExtension(filename?: string | null): string {
  if (!filename || !filename.includes('.')) return '';
  // 从**点后面第一位**开始截取
  return filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
}