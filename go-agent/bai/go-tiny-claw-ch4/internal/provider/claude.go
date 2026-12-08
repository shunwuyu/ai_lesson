package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strings"

	"go-tiny-claw-ch4/internal/schema"

	"github.com/joho/godotenv"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"
	"github.com/anthropics/anthropic-sdk-go/packages/param"
)

const defaultMaxTokens = 4096

// ClaudeProvider 通过 Anthropic 协议接入大模型（此处为智谱 GLM 的 Claude 兼容端点）
type ClaudeProvider struct {
	client anthropic.Client
	model  string
}

func NewZhipuClaudeProvider(model string) *ClaudeProvider {
	if err := godotenv.Load(); err != nil {
		log.Println("警告：未找到 .env 文件，将使用系统环境变量")
	}
	apiKey := os.Getenv("DEEPSEEK_API_KEY")
	if apiKey == "" {
		panic("请设置 DEEPSEEK_API_KEY 环境变量")
	}
	baseURL := "https://api.deepseek.com/anthropic"
	return &ClaudeProvider{
		client: anthropic.NewClient(
			option.WithAPIKey(apiKey),
			option.WithBaseURL(baseURL),
		),
		model: model,
	}
}

func (p *ClaudeProvider) Generate(ctx context.Context, msgs []schema.Message, availableTools []schema.ToolDefinition) (*schema.Message, error) {
	var systemBlocks []anthropic.TextBlockParam
	var claudeMsgs []anthropic.MessageParam

	for _, msg := range msgs {
		switch msg.Role {
		case schema.RoleSystem:
			// Anthropic 协议没有 system 角色，系统提示词单独放在 top-level 的 System 字段
			systemBlocks = append(systemBlocks, anthropic.TextBlockParam{Text: msg.Content})

		case schema.RoleUser:
			if msg.ToolCallID != "" {
				// 工具执行结果必须以 tool_result 块的形式放在 user 消息里
				claudeMsgs = append(claudeMsgs, anthropic.NewUserMessage(
					anthropic.NewToolResultBlock(msg.ToolCallID, msg.Content, false),
				))
			} else {
				claudeMsgs = append(claudeMsgs, anthropic.NewUserMessage(
					anthropic.NewTextBlock(msg.Content),
				))
			}

		case schema.RoleAssistant:
			var blocks []anthropic.ContentBlockParamUnion
			if msg.Content != "" {
				blocks = append(blocks, anthropic.NewTextBlock(msg.Content))
			}
			for _, tc := range msg.ToolCalls {
				blocks = append(blocks, anthropic.NewToolUseBlock(tc.ID, tc.Arguments, tc.Name))
			}
			// 空 assistant 消息在 Anthropic 协议里非法，直接跳过
			if len(blocks) > 0 {
				claudeMsgs = append(claudeMsgs, anthropic.NewAssistantMessage(blocks...))
			}
		}
	}

	var claudeTools []anthropic.ToolUnionParam
	for _, toolDef := range availableTools {
		claudeTools = append(claudeTools, anthropic.ToolUnionParam{
			OfTool: &anthropic.ToolParam{
				Name:        toolDef.Name,
				Description: param.NewOpt(toolDef.Description),
				// ExtraFields 会原样写入 JSON schema（type/properties/required 等）
				InputSchema: anthropic.ToolInputSchemaParam{
					ExtraFields: toSchemaMap(toolDef.InputSchema),
				},
			},
		})
	}

	params := anthropic.MessageNewParams{
		Model:     anthropic.Model(p.model),
		MaxTokens: defaultMaxTokens,
		Messages:  claudeMsgs,
	}
	if len(systemBlocks) > 0 {
		params.System = systemBlocks
	}
	if len(claudeTools) > 0 {
		params.Tools = claudeTools
	}

	resp, err := p.client.Messages.New(ctx, params)
	if err != nil {
		return nil, fmt.Errorf("Claude/Zhipu API 请求失败: %w", err)
	}

	resultMsg := &schema.Message{Role: schema.RoleAssistant}
	var textParts []string

	for _, block := range resp.Content {
		switch block.Type {
		case "text":
			textParts = append(textParts, block.Text)
		case "tool_use":
			toolUse := block.AsToolUse()
			resultMsg.ToolCalls = append(resultMsg.ToolCalls, schema.ToolCall{
				ID:        toolUse.ID,
				Name:      toolUse.Name,
				Arguments: toolUse.Input,
			})
		}
	}
	resultMsg.Content = strings.Join(textParts, "")

	return resultMsg, nil
}

func toSchemaMap(v interface{}) map[string]interface{} {
	if m, ok := v.(map[string]interface{}); ok {
		return m
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	var m map[string]interface{}
	if err := json.Unmarshal(b, &m); err != nil {
		return nil
	}
	return m
}
