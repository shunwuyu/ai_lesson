// internal/tools/registry.go
package tools

import (
	"context"

	"github.com/shunwuyu/go-tiny-claw-ch2/internal/schema"
)

type Registry interface {
	GetAvailableTools() []schema.ToolDefinition
	Execute(ctx context.Context, call schema.ToolCall) schema.ToolResult
}
