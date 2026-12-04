package main

import (
	"context"
	"log"
	"os"

	"github.com/shunwuyu/go-tiny-claw-ch2/internal/engine"
	"github.com/shunwuyu/go-tiny-claw-ch2/internal/schema"
)

type mockProvider struct {
	turn int
}

// **方法接收者**
func (m *mockProvider) Generate(ctx context.Context, msgs []schema.Message, _ []schema.ToolDefinition) (*schema.Message, error) {
	m.turn++
	if m.turn == 1 {
		// 第一次调用，返回一个包含 bash 工具调用的消息
		return &schema.Message{
			Role:    schema.RoleAssistant,
			Content: "让我来看看当前目录下有什么文件。",
			ToolCalls: []schema.ToolCall{
				// 存原始 JSON 原文，先不拆开解析，要用的时候再处理。
				{ID: "call_123", Name: "bash", Arguments: []byte(`{"command": "ls -la"}`)},
			},
		}, nil
	}
	// 返回一组
	return &schema.Message{
		Role:    schema.RoleAssistant,
		Content: "我看到了文件列表，里面包含 main.go，任务完成！",
	}, nil
}

type mockRegistry struct{}

func (m *mockRegistry) GetAvailableTools() []schema.ToolDefinition { return nil }

func (m *mockRegistry) Execute(ctx context.Context, call schema.ToolCall) schema.ToolResult {
	return schema.ToolResult{
		ToolCallID: call.ID,
		Output:     "-rw-r--r--  1 user group  234 Oct 24 10:00 main.go\n",
		IsError:    false,
	}
}

func main() {
	// 获取当前工作目录
	workDir, _ := os.Getwd()
	// 创建模拟的 LLMProvider 和 Registry
	p := &mockProvider{}
	r := &mockRegistry{}

	eng := engine.NewAgentEngine(p, r, workDir)
	// 拿一个干干净净、没有超时、不能取消的基础 context 当根用
	err := eng.Run(context.Background(), "帮我检查当前目录的文件")
	if err != nil {
		log.Fatalf("引擎崩溃: %v", err)
	}
}
