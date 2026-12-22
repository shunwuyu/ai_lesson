// // cmd/claw/main.go
// package main

// import (
// 	"context"
// 	"log"
// 	"os"

// 	"go-tiny-claw-ch5/internal/engine"
// 	"go-tiny-claw-ch5/internal/provider"
// 	"go-tiny-claw-ch5/internal/tools"

// 	"github.com/joho/godotenv"
// )

// func main() {
// 	if err := godotenv.Load(); err != nil {
// 		log.Println("警告：未找到 .env 文件，将使用系统环境变量")
// 	}
// 	// 确保设置了 DEEPSEEK_API_KEY
// 	if os.Getenv("DEEPSEEK_API_KEY") == "" {
// 		log.Fatal("请先导出 DEEPSEEK_API_KEY 环境变量")
// 	}

// 	// 1. 获取工作区物理边界
// 	workDir, _ := os.Getwd()

// 	// 2. 初始化真实的大脑 (指向智谱 GLM-4.5，使用上一讲的 OpenAI 适配器)
// 	llmProvider := provider.NewDeepseekOpenAIProvider("deepseek-v4-flash")
// 	// llmProvider := provider.NewDeepSeekClaudeProvider("deepseek-v4-flash")

// 	// 3. 初始化真实的 Tool Registry
// 	registry := tools.NewRegistry()

// 	// 4. 将真实的 ReadFile 工具挂载到注册表中
// 	readFileTool := tools.NewReadFileTool(workDir)
// 	registry.Register(readFileTool)
// 	registry.Register(tools.NewEditFileTool(workDir))
// 	registry.Register(tools.NewWriteFileTool(workDir))
// 	registry.Register(tools.NewBashTool(workDir))

// 	// 5. 实例化核心引擎，由于任务简单，我们关闭思考阶段 (EnableThinking = false) 以加快速度
// 	eng := engine.NewAgentEngine(llmProvider, registry, workDir, false)

// 	// 6. 下发一个必须通过真实工具才能完成的任务
// 	// prompt := "请调用工具读取一下当前工作区目录下 hello.txt 文件的内容，并用一句话向我总结它说了什么。"
// 	prompt := `
// 	请帮我执行以下操作：
// 	1. 用 bash 查看一下我当前电脑的 Go 版本。
// 	2. 帮我写一个简单的 helloworld.go 文件，输出 "Hello, go-tiny-claw!"。
// 	3. 用 bash 编译并运行这个 go 文件，确认它能正常工作。
// 	`

// 	err := eng.Run(context.Background(), prompt)
// 	if err != nil {
// 		log.Fatalf("引擎运行崩溃: %v", err)
// 	}
// }
