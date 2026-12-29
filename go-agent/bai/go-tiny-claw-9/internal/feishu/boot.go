package feishu

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strings"

	"go-tiny-claw-9/internal/engine"

	"github.com/joho/godotenv"
	// 飞书 Go SDK 里专门用来注册、分发各种事件回调（消息、验证）的路由调度器
	// 门卫收到一堆快递（各种事件：消息、加好友、url 验证），Dispatcher 先拆开、识别包裹类型，
	// 然后转给提前登记好对应的处理函数，它自己不干活，只负责匹配和派送。
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher"
	// 书 Go SDK 的即时通讯模块，用来发消息、读消息、操作会话等 IM 相关接口。
	larkim "github.com/larksuite/oapi-sdk-go/v3/service/im/v1"
	// 飞书 Go SDK 的主包，提供客户端、配置、公共能力，是调用飞书各个业务服务的入口。
	// 国外品牌名 对标slack
	lark "github.com/larksuite/oapi-sdk-go/v3"
)

// FeishuBot 飞书机器人结构体
type FeishuBot struct {
	client    *lark.Client
	appID     string
	appSecret string
	// 引擎 用来执行智能体任务的引擎
	engine *engine.AgentEngine
}

func NewFeishuBot(eng *engine.AgentEngine) *FeishuBot {
	if err := godotenv.Load(); err != nil {
		fmt.Println("加载 .env 失败:", err)
	}
	appID := os.Getenv("FEISHU_APP_ID")
	appSecret := os.Getenv("FEISHU_APP_SECRET")

	if appID == "" || appSecret == "" {
		log.Fatal("请设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET")
	}
	// 创建飞书客户端
	client := lark.NewClient(appID, appSecret)

	return &FeishuBot{
		client:    client,
		appID:     appID,
		appSecret: appSecret,
		engine:    eng,
	}
}

// 返回一个事件调度器对象的指针。
// 事件调度器 用来注册、分发各种事件回调（消息、验证）的路由调度器。
func (b *FeishuBot) GetEventDispatcher() *dispatcher.EventDispatcher {
	fmt.Println("----------------------------")
	if err := godotenv.Load(); err != nil {
		fmt.Println("加载 .env 失败:", err)
	}
	encryptKey := os.Getenv("FEISHU_ENCRYPT_KEY")
	verifyToken := os.Getenv("FEISHU_VERIFY_TOKEN")
	// 创建事件调度器
	// 来自包
	// `verifyToken` 用来确认“这请求是不是飞书发来的”，
	// `encryptKey` 用来解密“飞书加密的消息内容”，
	handler := dispatcher.NewEventDispatcher(verifyToken, encryptKey).
		// 用户向机器人发送消息时触发
		OnP2MessageReceiveV1(func(ctx context.Context, event *larkim.P2MessageReceiveV1) error {
			// 解析消息内容
			// 从 JSON 字符串中提取文本内容
			// 去掉 JSON 格式的包裹
			contentStr := *event.Event.Message.Content
			contentStr = strings.TrimPrefix(contentStr, `{"text":"`)
			contentStr = strings.TrimSuffix(contentStr, `"}`)
			log.Printf("[Feishu] contentStr: %s\n", contentStr)
			// 从 JSON 字符串中提取会话 ID
			chatId := *event.Event.Message.ChatId
			log.Printf("[Feishu] 收到会话 %s 消息: %s\n", chatId, contentStr)
			// 新建一个 协程 来处理消息
			go b.handleAgentRun(chatId, contentStr)

			return nil
		}).
		// 订阅飞书 P2 版本消息已读事件，消息被用户读了就触发回调
		// 用户读取你发的消息时触发，例如对方已读后你停止重发提醒。
		OnP2MessageReadV1(func(ctx context.Context, event *larkim.P2MessageReadV1) error {
			// 消息已读事件，静默忽略
			return nil
		}).
		// 用户进入与机器人的单聊会话时触发的事件。
		// 可自动发送欢迎语或引导菜单。
		OnP2ChatAccessEventBotP2pChatEnteredV1(func(ctx context.Context, event *larkim.P2ChatAccessEventBotP2pChatEnteredV1) error {
			return nil
		})
	return handler
}

func (b *FeishuBot) handleAgentRun(chatId string, prompt string) {
	reporter := &FeishuReporter{
		client: b.client,
		chatId: chatId,
	}

	err := b.engine.Run(context.Background(), prompt, reporter)
	if err != nil {
		reporter.sendMsg(fmt.Sprintf("❌ Agent 运行崩溃: %v", err))
	}
}

type FeishuReporter struct {
	client *lark.Client
	chatId string
}

func (r *FeishuReporter) sendMsg(text string) {
	// Build text message content
	textContent := map[string]string{
		"text": text,
	}
	// 序列化为 JSON 字符串
	contentBytes, _ := json.Marshal(textContent)
	// 转换为字符串
	contentStr := string(contentBytes)
	// 构建创建消息请求
	msgReq := larkim.NewCreateMessageReqBuilder().
		// 接收 ID 类型，单聊会话
		ReceiveIdType(larkim.CreateMessageV1ReceiveIDTypeChatId).
		// 消息体
		Body(larkim.NewCreateMessageReqBodyBuilder().
			// 接收 ID
			ReceiveId(r.chatId).
			// 消息类型，文本消息
			MsgType(larkim.MsgTypeText).
			// 消息内容
			Content(contentStr).
			Build()).
		Build()

	_, _ = r.client.Im.Message.Create(context.Background(), msgReq)
}

func (r *FeishuReporter) OnThinking(ctx context.Context) {
	r.sendMsg("🤔 模型正在慢思考 (Thinking)...")
}

func (r *FeishuReporter) OnToolCall(ctx context.Context, toolName string, args string) {
	r.sendMsg(fmt.Sprintf("🛠️ **正在执行工具**：`%s`\n参数：`%s`", toolName, args))
}

func (r *FeishuReporter) OnToolResult(ctx context.Context, toolName string, result string, isError bool) {
	if isError {
		r.sendMsg(fmt.Sprintf("⚠️ **执行报错** (%s)：\n%s", toolName, result))
	} else {
		r.sendMsg(fmt.Sprintf("✅ **执行成功** (%s)", toolName))
	}
}

func (r *FeishuReporter) OnMessage(ctx context.Context, content string) {
	r.sendMsg(content)
}

// 编译期“接口核对”：把`(*FeishuReporter)(nil)` 这个空指针赋给`engine.Reporter` ，
// 若不实现该接口就报错；`_` 表示只检查不存变量，不影响运行。
// 这是类型转换：把无类型的`nil` 转换成`*FeishuReporter` 类型的空指针。
var _ engine.Reporter = (*FeishuReporter)(nil)
