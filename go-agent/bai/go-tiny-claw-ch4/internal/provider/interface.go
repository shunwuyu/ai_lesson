package provider

import (
	// context 用来在协程间传递取消、超时信号和请求元数据，控制任务生命周期。
	"context"

	"github.com/shunwuyu/go-tiny-claw-ch4/internal/schema"
)

// LLMProvider defines the unified interface for communicating with large models
// 定义 LLMProvider 接口，Generate 接收上下文、消息、工具，返回消息指针或错误。
// `type`：用来**定义新类型**（接口也是一种类型）
// `interface`：关键字，标明这个类型是接口类型
type LLMProvider interface {
	// Generate receives the current context history and available tools list, returns the model response
	// **本次调用的上下文**
	// 返回一个**消息结构体的指针** 或一个错误
	Generate(ctx context.Context, messages []schema.Message, availableTools []schema.ToolDefinition) (*schema.Message, error)
}
