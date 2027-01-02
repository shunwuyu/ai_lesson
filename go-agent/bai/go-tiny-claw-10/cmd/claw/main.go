// cmd/claw/main.go
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	"go-tiny-claw-10/internal/engine"
	"go-tiny-claw-10/internal/provider"
	"go-tiny-claw-10/internal/tools"

	"github.com/joho/godotenv"
)

func main() {

	if err := godotenv.Load(); err != nil {
		fmt.Println("加载 .env 失败:", err)
	}

	if os.Getenv("ZHIPU_API_KEY") == "" {
		log.Fatal("请先导出 ZHIPU_API_KEY 环境变量")
	}

	workDir, _ := os.Getwd()
	workDir += "/workspace"

	llmProvider := provider.NewZhipuOpenAIProvider("glm-5.3-flash")
	registry := tools.NewRegistry()

	registry.Register(tools.NewReadFileTool(workDir))
	registry.Register(tools.NewWriteFileTool(workDir))
	registry.Register(tools.NewBashTool(workDir))
	registry.Register(tools.NewEditFileTool(workDir))

	// 实例化引擎，开启慢思考
	eng := engine.NewAgentEngine(llmProvider, registry, workDir, true)
	// 【注入新实现的终端输出器】
	reporter := engine.NewTerminalReporter()

	prompt := `
    我需要在当前目录下新建一个 ping.go，提供一个简单的 http ping 接口。
    写完之后，帮我把代码用 git 提交一下。
    `

	err := eng.Run(context.Background(), prompt, reporter)
	if err != nil {
		log.Fatalf("引擎运行崩溃: %v", err)
	}
}
