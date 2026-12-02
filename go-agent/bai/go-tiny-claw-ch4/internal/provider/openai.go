// internal/provider/openai.go
// OpenAI 格式适配器
package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"

	"github.com/joho/godotenv"
	// openai-go/v3 是 OpenAI 官方的 Go 语言 SDK
	"github.com/openai/openai-go/v3"

	// option 是 OpenAI 官方的 Go 语言 SDK 提供的选项参数
	"github.com/openai/openai-go/v3/option"
	// shared 是 OpenAI 官方的 Go 语言 SDK 提供的共享结构体
	"github.com/openai/openai-go/v3/shared"
	// schema 是 Tiny Claw 项目的消息结构体
	"github.com/shunwuyu/go-tiny-claw-ch4/internal/schema"
)

// OpenAIProvider 实现 LLMProvider 接口
// go 没有类
// **struct（结构体）**：存放字段
// **接收器方法（receiver method）**：给 struct 绑定方法

type OpenAIProvider struct {
	client openai.Client // 值类型，非指针
	model  string
}

// NewDeepseekOpenAIProvider 构造函数：基于 OpenAI V3 SDK，指向 DeepSeek 底座
func NewDeepseekOpenAIProvider(model string) *OpenAIProvider {
	// 从环境变量加载 DeepSeek API 密钥
	// **短变量声明**
	err := godotenv.Load()
	if err != nil {
		log.Printf("warn: no .env file loaded: %v", err)
	}
	apiKey := os.Getenv("DEEPSEEK_API_KEY")
	if apiKey == "" {
		// 抛出致命异常：如果环境变量未设置，程序会立即崩溃
		panic("请设置 DEEPSEEK_API_KEY 环境变量")
	}
	// 核心：使用 DeepSeek 官方的 OpenAI 兼容端点
	baseURL := "https://api.deepseek.com/v1/"
	// **& 拿地址**
	// **新建 OpenAIProvider 结构体，拿到它的指针返回**
	// `*`：解引用，通过指针拿到原始值
	return &OpenAIProvider{
		client: openai.NewClient(option.WithAPIKey(apiKey), option.WithBaseURL(baseURL)),
		model:  model,
	}
}

// (p *OpenAIProvider) **指针接收器**
func (p *OpenAIProvider) Generate(ctx context.Context, msgs []schema.Message, availableTools []schema.ToolDefinition) (*schema.Message, error) {
	// **`var`**：先声明变量，后面再赋值；也可以只声明不赋值
	// **联合类型** 可以装 system /user/assistant /tool 任意一种角色的消息结构体
	var openaiMsgs []openai.ChatCompletionMessageParamUnion

	// 1. 翻译上下文消息
	// `range` 遍历切片 / 数组，返回两个值：**索引、元素副本**
	for _, msg := range msgs {
		switch msg.Role {
		case schema.RoleSystem:
			openaiMsgs = append(openaiMsgs, openai.SystemMessage(msg.Content))
		// **工具结果消息的 role 仍然标记成 `RoleUser`，靠额外字段 `ToolCallID` 区分它是工具返回**
		// 为兼容 OpenAI 与 Claude 差异，内部不单独设 Tool 角色，工具结果归为 User，
		// 靠 ToolCallID 区分，简化双向转换。
		case schema.RoleUser:
			if msg.ToolCallID != "" {
				// 注意：v3 新版参数顺序是 (content, toolCallID)
				openaiMsgs = append(openaiMsgs, openai.ToolMessage(msg.Content, msg.ToolCallID))
			} else {
				openaiMsgs = append(openaiMsgs, openai.UserMessage(msg.Content))
			}

		case schema.RoleAssistant:
			// 声明并初始化一个空的助手消息结构体变量 astParam，用来组装 assistant 消息，后续填充内容与工具调用信息。
			astParam := openai.ChatCompletionAssistantMessageParam{}
			// 把模型返回的文本内容，包装成 SDK 要求的**字符串联合类型**，赋值给助手消息的 Content 字段。
			if msg.Content != "" {
				astParam.Content = openai.ChatCompletionAssistantMessageParamContentUnion{
					// **接收 string，返回 *string**
					OfString: openai.String(msg.Content),
				}
			}

			// 【重要】如果历史包含 ToolCalls，必须原样放回，以维系大模型的逻辑链
			if len(msg.ToolCalls) > 0 {
				var toolCalls []openai.ChatCompletionMessageToolCallUnionParam
				for _, tc := range msg.ToolCalls {
					// OfFunction 对应 GetFunction()，字段类型严格要求为指针
					toolCalls = append(toolCalls, openai.ChatCompletionMessageToolCallUnionParam{
						OfFunction: &openai.ChatCompletionMessageFunctionToolCallParam{
							ID:   tc.ID,
							Type: "function",
							Function: openai.ChatCompletionMessageFunctionToolCallFunctionParam{
								Name: tc.Name,
								// **接收 string，返回 *string**
								// `tc.Arguments` 的类型是`json.RawMessage`
								// 把原始 JSON 字节转成字符串
								Arguments: string(tc.Arguments),
							},
						},
					})
				}
				astParam.ToolCalls = toolCalls
			}

			openaiMsgs = append(openaiMsgs, openai.ChatCompletionMessageParamUnion{
				OfAssistant: &astParam,
			})
		}
	}

	// 2. 翻译工具定义 (v3 新 API 特性适配)
	var openaiTools []openai.ChatCompletionToolUnionParam
	for _, toolDef := range availableTools {
		var params shared.FunctionParameters

		// 尝试直接断言，如果不成功则通过 JSON 往返序列化来保证类型匹配
		if m, ok := toolDef.InputSchema.(map[string]interface{}); ok {
			params = shared.FunctionParameters(m)
		} else {
			// fallback：JSON 往返序列化
			b, _ := json.Marshal(toolDef.InputSchema)
			_ = json.Unmarshal(b, &params)
		}

		openaiTools = append(openaiTools, openai.ChatCompletionFunctionTool(
			shared.FunctionDefinitionParam{
				Name:        toolDef.Name,
				Description: openai.String(toolDef.Description),
				Parameters:  params,
			},
		))
	}

	// 3. 构建请求并发送
	params := openai.ChatCompletionNewParams{
		Model:    p.model,
		Messages: openaiMsgs,
	}

	// 【慢思考机制支撑】仅当 availableTools 存在时才挂载 Tools
	if len(openaiTools) > 0 {
		params.Tools = openaiTools
	}

	resp, err := p.client.Chat.Completions.New(ctx, params)
	if err != nil {
		return nil, fmt.Errorf("OpenAI/Zhipu API 请求失败: %w", err)
	}
	if len(resp.Choices) == 0 {
		return nil, fmt.Errorf("API 返回了空的 Choices")
	}

	// 4. 将 API Response 反向翻译为内部 schema.Message
	choice := resp.Choices[0].Message
	resultMsg := &schema.Message{
		Role:    schema.RoleAssistant,
		Content: choice.Content,
	}

	for _, tc := range choice.ToolCalls {
		if tc.Type == "function" {
			resultMsg.ToolCalls = append(resultMsg.ToolCalls, schema.ToolCall{
				ID:        tc.ID,
				Name:      tc.Function.Name,
				Arguments: []byte(tc.Function.Arguments), // 提取 JSON 字符串字节
			})
		}
	}

	return resultMsg, nil
}
