package main

import (
	"context"
	"log"
	"os"

	"github.com/joho/godotenv"

	"go-tiny-claw-ch4/internal/engine"
	"go-tiny-claw-ch4/internal/provider"
	"go-tiny-claw-ch4/internal/schema"
)

type mockRegistry struct{}

func (m *mockRegistry) GetAvailableTools() []schema.ToolDefinition {
	return []schema.ToolDefinition{
		{
			Name:        "get_weather",
			Description: "获取指定城市的当前天气情况。",
			InputSchema: map[string]interface{}{
				"type": "object",
				"properties": map[string]interface{}{
					"city": map[string]interface{}{
						"type": "string",
					},
				},
				"required": []string{"city"},
			},
		},
	}
}

func (m *mockRegistry) Execute(ctx context.Context, call schema.ToolCall) schema.ToolResult {
	log.Printf("  -> [Mock 工具执行] 获取 %s 的天气中...\n", call.Name)
	return schema.ToolResult{
		ToolCallID: call.ID,
		Output:     "API 返回：今天是晴天，气温 25 度。",
		IsError:    false,
	}
}

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("警告：未找到 .env 文件，将使用系统环境变量")
	}

	if os.Getenv("DEEPSEEK_API_KEY") == "" {
		log.Fatal("请先导出 DEEPSEEK_API_KEY 环境变量")
	}

	workDir, _ := os.Getwd()
	// llmProvider := provider.NewZhipuOpenAIProvider("deepseek-v4-flash")
	llmProvider := provider.NewZhipuClaudeProvider("deepseek-v4-flash")
	registry := &mockRegistry{}

	eng := engine.NewAgentEngine(llmProvider, registry, workDir, false)

	prompt := "我想去北京跑步，帮我查查天气适合吗？"

	err := eng.Run(context.Background(), prompt)
	if err != nil {
		log.Fatalf("引擎运行崩溃: %v", err)
	}
}
