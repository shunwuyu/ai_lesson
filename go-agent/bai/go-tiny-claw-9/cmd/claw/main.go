// cmd/claw/main.go
package main

import (
	"fmt"
	"go-tiny-claw-9/internal/engine"
	"go-tiny-claw-9/internal/feishu"
	"go-tiny-claw-9/internal/provider"
	"go-tiny-claw-9/internal/tools"
	"log"
	"net/http"
	"os"

	"github.com/joho/godotenv"
	// 封装飞书事件回调，自动验签、解密、分发事件，适配标准 http
	"github.com/larksuite/oapi-sdk-go/v3/core/httpserverext"
)

func main() {
	// 1. 初始化引擎依赖
	workDir, _ := os.Getwd()
	// 加载环境变量
	if err := godotenv.Load(); err != nil {
		fmt.Println("加载 .env 失败:", err)
	}
	// 只打印环境变量是否存在，避免把密钥明文打到日志（ZHIPU_API_KEY 在下方单独校验）
	for _, key := range []string{"FEISHU_APP_ID", "FEISHU_APP_SECRET", "FEISHU_ENCRYPT_KEY", "FEISHU_VERIFY_TOKEN"} {
		if os.Getenv(key) == "" {
			log.Printf("⚠️  环境变量未设置: %s", key)
		}
	}
	// 默认使用智谱 GLM-4
	if os.Getenv("ZHIPU_API_KEY") == "" {
		log.Fatal("请先导出 ZHIPU_API_KEY 环境变量")
	}

	llmProvider := provider.NewZhipuOpenAIProvider("glm-5.3-flash")

	registry := tools.NewRegistry()
	registry.Register(tools.NewReadFileTool(workDir))
	registry.Register(tools.NewWriteFileTool(workDir))
	registry.Register(tools.NewBashTool(workDir))
	registry.Register(tools.NewEditFileTool(workDir))

	// // 开启慢思考
	eng := engine.NewAgentEngine(llmProvider, registry, workDir, true)

	// // 2. 初始化飞书 Bot 调度器
	bot := feishu.NewFeishuBot(eng)
	// 用于处理飞书事件的函数
	// 分发器
	handler := httpserverext.NewEventHandlerFunc(bot.GetEventDispatcher())

	// // 3. 注册路由并启动 HTTP 服务
	// http.Request 是结构体，函数里要修改它，传指针避免拷贝、也能改原对象。
	// http.ResponseWriter 是接口， 接口存的是底层值的引用，传值就够，不需要 `*`
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write([]byte("<h1>hello world</h1>"))
	})
	// 飞书发一个 POST 到这个地址；`handler` 由飞书 SDK 的调度器生成zzxc
	http.HandleFunc("/webhook/event", func(w http.ResponseWriter, r *http.Request) {
		log.Printf("[Webhook] 收到请求: %s %s from %s\n", r.Method, r.URL.Path, r.RemoteAddr)
		handler(w, r)
	})

	port := ":48080"
	log.Printf("🚀 go-tiny-claw 飞书服务端已启动，正在监听 %s 端口\n", port)
	// 启动 HTTP 服务
	err := http.ListenAndServe(port, nil)
	if err != nil {
		log.Fatalf("服务器启动失败: %v", err)
	}
}
