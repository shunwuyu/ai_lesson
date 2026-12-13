// internal/provider/interface.go
package provider

import (
	"context"

	"go-tiny-claw-ch5/internal/schema"
)

// LLMProvider 定义了与大模型通信的统一接口。
type LLMProvider interface {
	// Generate 接收当前上下文历史与可用工具列表，返回模型响应。
	Generate(ctx context.Context, messages []schema.Message, availableTools []schema.ToolDefinition) (*schema.Message, error)
}
