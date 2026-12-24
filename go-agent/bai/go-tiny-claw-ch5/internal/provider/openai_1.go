package provider

// import (
// 	"context"
// 	"encoding/json"
// 	"fmt"
// 	"go-tiny-claw-ch5/internal/schema"
// 	"log"
// 	"os"

// 	"github.com/joho/godotenv"

// 	"github.com/openai/openai-go/v3"
// 	"github.com/openai/openai-go/v3/option"
// 	"github.com/openai/openai-go/v3/shared"
// )

// // loop.go 只依赖`LLMProvider` 接口，不感知厂商；换模型或换平台只改这一层，
// // 引擎逻辑零改动。
// // 它同时负责双向转换：出站拼装 messages/tools，入站把响应还原成统一的`Message` 。
// type OpenAIProvider struct {
// 	client openai.Client // 值类型，非指针
// 	model  string
// }

// func NewDeepseekOpenAIProvider(model string) *OpenAIProvider {
// 	if err := godotenv.Load(); err != nil {
// 		log.Println("警告：未找到 .env 文件，将使用系统环境变量")
// 	}
// 	godotenv.Overload()
// 	apiKey := os.Getenv("DEEPSEEK_API_KEY")
// 	fmt.Println(apiKey, "----------------")
// 	if apiKey == "" {
// 		// 严重错误，停止正常执行
// 		panic("请设置 DEEPSEEK_API_KEY 环境变量")
// 	}
// 	baseURL := "https://api.deepseek.com/v1"
// 	return &OpenAIProvider{
// 		client: openai.NewClient(
// 			option.WithAPIKey(apiKey),
// 			option.WithBaseURL(baseURL),
// 		),
// 		model: model,
// 	}
// }

// func (p *OpenAIProvider) Generate(ctx context.Context, msgs []schema.Message, availableTools []schema.ToolDefinition) (*schema.Message, error) {
// 	// 消息参数联合类型组成的切片
// 	// ChatCompletionSystemMessageParam
// 	// ChatCompletionUserMessageParam
// 	// ChatCompletionAssistantMessageParam
// 	// ChatCompletionToolMessageParam
// 	// 所有角色（user/assistant/system/tool 等）消息参数的联合类型

// 	// 调用前把统一的消息、工具定义，分别转成 OpenAI SDK 对应的格式再传给请求参数。
// 	var openaiMsgs []openai.ChatCompletionMessageParamUnion

// 	for _, msg := range msgs {
// 		switch msg.Role {
// 		case schema.RoleSystem:
// 			openaiMsgs = append(openaiMsgs, openai.SystemMessage(msg.Content))

// 		case schema.RoleUser:
// 			// 处理工具调用
// 			if msg.ToolCallID != "" {
// 				// 注意新版参数顺序是 (content, toolCallID)
// 				openaiMsgs = append(openaiMsgs, openai.ToolMessage(msg.Content, msg.ToolCallID))
// 			} else {
// 				openaiMsgs = append(openaiMsgs, openai.UserMessage(msg.Content))
// 			}
// 		// 处理助手消息
// 		case schema.RoleAssistant:
// 			// assistant 简写 ast
// 			// **角色为 assistant 的对话消息参数类型**
// 			// 创建一个空的 assistant 消息结构体，稍后填入 content 与 tool_calls，再组装发送。
// 			astParam := openai.ChatCompletionAssistantMessageParam{}
// 			// 联合类型有多种放内容的方式，这里选 “纯字符串” 的方式。
// 			if msg.Content != "" {
// 				// 可以是纯文本字符串，或是多模态内容块数组
// 				// 只走纯文本那条路 多模态 先不处理
// 				astParam.Content = openai.ChatCompletionAssistantMessageParamContentUnion{
// 					OfString: openai.String(msg.Content),
// 				}
// 			}

// 			if len(msg.ToolCalls) > 0 {
// 				// 工具调用的联合类型
// 				var toolCalls []openai.ChatCompletionMessageToolCallUnionParam
// 				for _, tc := range msg.ToolCalls {
// 					// OfFunction 对应 GetFunction()，字段类型为 *ChatCompletionMessageFunctionToolCallParam
// 					toolCalls = append(toolCalls, openai.ChatCompletionMessageToolCallUnionParam{
// 						OfFunction: &openai.ChatCompletionMessageFunctionToolCallParam{
// 							ID:   tc.ID,
// 							Type: "function",
// 							Function: openai.ChatCompletionMessageFunctionToolCallFunctionParam{
// 								Name: tc.Name,
// 								// 工具调用参数，字符串格式
// 								Arguments: string(tc.Arguments),
// 							},
// 						},
// 					})
// 				}
// 				astParam.ToolCalls = toolCalls
// 			}
// 			// 把这条组装好的 assistant 消息，加到消息数组里发给大模型。
// 			openaiMsgs = append(openaiMsgs, openai.ChatCompletionMessageParamUnion{
// 				OfAssistant: &astParam,
// 			})
// 		}
// 	}

// 	// v3 新 API：ChatCompletionToolUnionParam + ChatCompletionFunctionTool()
// 	// OfFunction 普通函数
// 	// OfCustom   自由文本输入
// 	var openaiTools []openai.ChatCompletionToolUnionParam
// 	// 将工具定义转成 OpenAI SDK 对应的格式
// 	for _, toolDef := range availableTools {
// 		// 把工具入参的 JSON Schema 包成 SDK 要求的参数格式
// 		var params shared.FunctionParameters
// 		// `InputSchema` 是**给大模型看的参数说明书**
// 		// Go 的类型断言：试着把 `InputSchema` 转成 `map[string]interface{}`
// 		// interface{} 放开
// 		if m, ok := toolDef.InputSchema.(map[string]interface{}); ok {
// 			// 把符合 JSON Schema 的 `map`，转换成 OpenAI SDK 要求的函数参数类型 `shared.FunctionParameters`
// 			params = shared.FunctionParameters(m)
// 		} else {
// 			// fallback：JSON 往返
// 			// 把 `InputSchema` 转成 JSON 字符串，再反序列化成 `shared.FunctionParameters`
// 			b, _ := json.Marshal(toolDef.InputSchema)
// 			_ = json.Unmarshal(b, &params)
// 		}

// 		openaiTools = append(openaiTools, openai.ChatCompletionFunctionTool(
// 			shared.FunctionDefinitionParam{
// 				Name:        toolDef.Name,
// 				Description: openai.String(toolDef.Description),
// 				Parameters:  params,
// 			},
// 		))
// 	}

// 	params := openai.ChatCompletionNewParams{
// 		Model:    p.model,
// 		Messages: openaiMsgs,
// 	}
// 	if len(openaiTools) > 0 {
// 		//
// 		params.Tools = openaiTools
// 	}
// 	// 发送请求
// 	// ctx 就是这次请求的控制令牌 可以用来超时、主动取消这个大模型调用、传递请求链路信息
// 	resp, err := p.client.Chat.Completions.New(ctx, params)
// 	if err != nil {
// 		return nil, fmt.Errorf("OpenAI/DeepSeek 请求失败: %w", err)
// 	}
// 	if len(resp.Choices) == 0 {
// 		return nil, fmt.Errorf("API 返回了空的 Choices")
// 	}
// 	// 解析响应
// 	choice := resp.Choices[0].Message
// 	// 生成助手消息
// 	resultMsg := &schema.Message{
// 		Role:    schema.RoleAssistant,
// 		Content: choice.Content,
// 	}
// 	// 处理工具调用
// 	for _, tc := range choice.ToolCalls {
// 		if tc.Type == "function" {
// 			resultMsg.ToolCalls = append(resultMsg.ToolCalls, schema.ToolCall{
// 				ID:        tc.ID,
// 				Name:      tc.Function.Name,
// 				Arguments: []byte(tc.Function.Arguments),
// 			})
// 		}
// 	}

// 	return resultMsg, nil
// }
