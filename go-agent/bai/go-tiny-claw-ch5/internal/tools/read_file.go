package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"go-tiny-claw-ch5/internal/schema"
	"io"
	"os"

	// `path/filepath` 专门处理本地操作系统的文件路径
	"path/filepath"
)

// ReadFileTool 实现了读取本地文件内容的工具
type ReadFileTool struct {
	workDir string
}

func NewReadFileTool(workDir string) *ReadFileTool {
	return &ReadFileTool{workDir: workDir}
}

func (t *ReadFileTool) Name() string {
	return "read_file"
}

func (t *ReadFileTool) Definition() schema.ToolDefinition {
	return schema.ToolDefinition{
		Name:        t.Name(),
		Description: "读取指定路径的文件内容。请提供相对工作区的路径。",
		InputSchema: map[string]interface{}{
			"type": "object",
			"properties": map[string]interface{}{
				"path": map[string]interface{}{
					"type":        "string",
					"description": "要读取的文件路径，如 cmd/claw/main.go",
				},
			},
			"required": []string{"path"},
		},
	}
}

// readFileArgs 内部定义用于反序列化的结构体
type readFileArgs struct {
	Path string `json:"path"`
}

func (t *ReadFileTool) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	var input readFileArgs
	// 反序列化 args 到 input
	// `if` 简短语句语法
	// 把一段 JSON 字节数据解析，转成 Go 里对应的结构体变量。
	// marshal：序列化 / 编组（Go 对象 → JSON）。
	// `&input` 是取 input 的内存地址，传给 Unmarshal，让它直接往 input 里填解析出来的数据。
	if err := json.Unmarshal(args, &input); err != nil {
		// 格式化生成一个带文本和原始错误信息的 error 对象。
		return "", fmt.Errorf("参数解析失败：%w", err)
	}
	// 2. 拼接绝对路径 (注意：生产环境中需要做路径穿越检测防范，防止 ../../etc/passwd)
	fullPath := filepath.Join(t.workDir, input.Path)
	// 执行物理IO 操作
	file, err := os.Open(fullPath)
	if err != nil {
		return "", fmt.Errorf("打开文件失败: %w", err)
	}
	// 函数快要退出的时候自动把这个文件关掉，防止漏关。 异步回收资源，避免阻塞主程序
	defer file.Close()

	content, err := io.ReadAll(file)

	if err != nil {
		return "", fmt.Errorf("读取文件内容失败：%w", err)
	}

	// 4. 【核心防线】长度截断保护 // 为了防止大模型读取几百 MB 的日志文件导致
	//  Context 瞬间爆炸 (OOM)， // 我们在工具内部直接进行物理截断。

	const maxLen = 8000
	if len(content) > maxLen {
		truncatedMsg := fmt.Sprintf("%s\n\n...[由于内容过长，已被系统截断至前 %d 字节]...", string(content[:maxLen]), maxLen)
		return truncatedMsg, nil
	}

	return string(content), nil
}
