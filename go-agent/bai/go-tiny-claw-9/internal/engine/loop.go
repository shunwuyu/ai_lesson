// internal/engine/loop.go
package engine

import (
	"context"
	"fmt"
	"log"
	"sync"

	"go-tiny-claw-9/internal/provider"
	"go-tiny-claw-9/internal/schema"
	"go-tiny-claw-9/internal/tools"
)

type AgentEngine struct {
	provider       provider.LLMProvider
	registry       tools.Registry
	WorkDir        string
	EnableThinking bool
}

func NewAgentEngine(p provider.LLMProvider, r tools.Registry, workDir string, enableThinking bool) *AgentEngine {
	return &AgentEngine{
		provider:       p,
		registry:       r,
		WorkDir:        workDir,
		EnableThinking: enableThinking,
	}
}

// Run 方法新增了 Reporter 参数
func (e *AgentEngine) Run(ctx context.Context, userPrompt string, reporter Reporter) error {
	log.Printf("[Engine] 引擎启动，锁定工作区: %s\n", e.WorkDir)

	contextHistory := []schema.Message{
		{Role: schema.RoleSystem, Content: "You are go-tiny-claw, an expert coding assistant."},
		{Role: schema.RoleUser, Content: userPrompt},
	}

	turnCount := 0

	for {
		turnCount++
		availableTools := e.registry.GetAvailableTools()

		// ================= Phase 1: Thinking =================
		if e.EnableThinking {
			if reporter != nil {
				// 【触发 Reporter】: 开始慢思考
				reporter.OnThinking(ctx)
			}

			thinkResp, err := e.provider.Generate(ctx, contextHistory, nil)
			// 这是错误分支，直接 return 给调用方处理；Reporter 只负责正常流程的展示。
			if err != nil {
				return fmt.Errorf("Thinking 生成失败: %w", err)
			}
			// 【触发 Reporter】: 输出慢思考结果
			if thinkResp.Content != "" {
				// thinkResp 它本身就是指针
				// contextHistory 存的是`schema.Message` 值
				// 所以要加`*` 解引用，把指针指向的值拷进去
				// `*` 是一元前缀运算符，叫 解引用运算符
				contextHistory = append(contextHistory, *thinkResp)
			}
		}

		// ================= Phase 2: Action =================
		actionResp, err := e.provider.Generate(ctx, contextHistory, availableTools)
		if err != nil {
			return fmt.Errorf("Action 生成失败: %w", err)
		}

		contextHistory = append(contextHistory, *actionResp)

		if actionResp.Content != "" && reporter != nil {
			// 【触发 Reporter】: 输出阶段性总结或最终回复
			reporter.OnMessage(ctx, actionResp.Content)
		}

		// ================= 执行退出与并发控制 =================
		if len(actionResp.ToolCalls) == 0 {
			break
		}
		// 并发
		// `make` 只用于 slice、map、channel，作用是创建并初始化它们；
		// 这里创建一个长度为 len(ToolCalls)、元素为零值的切片，供并发写入。
		observationMsgs := make([]schema.Message, len(actionResp.ToolCalls))
		// `sync.WaitGroup` 是 Go 的并发计数器：每个 goroutine 用`Add(1)`
		//  登记，用`Done()` 减一；主协程调用`Wait()` 阻塞，
		//  直到计数归零，从而确保所有并发工具都执行完后再继续。
		var wg sync.WaitGroup

		for i, toolCall := range actionResp.ToolCalls {
			// 计数加一
			wg.Add(1)
			// 启动一个新的 goroutine，立即并发执行这个匿名函数
			// 闭包捕获了当前的索引和工具调用，确保每个 goroutine 都是独立的
			go func(idx int, call schema.ToolCall) {
				// `defer` 就是不管函数正常返回还是 panic，
				// 都把后面这句代码留到函数快结束时才执行，常用来收尾
				// 当 goroutine 执行完成后，调用`Done()` 减一
				defer wg.Done()

				if reporter != nil {
					// 【触发 Reporter】: 报告即将在底层执行的工具
					reporter.OnToolCall(ctx, call.Name, string(call.Arguments))
				}

				result := e.registry.Execute(ctx, call)

				if reporter != nil {
					// 为了防止大文件读取导致飞书消息过长被截断，我们仅汇报工具执行状态
					// 注意：传递给大模型的 observationMsgs 依然是完整数据，只是人类看到的 Reporter 是缩略版
					displayOutput := result.Output
					if len(displayOutput) > 200 {
						displayOutput = displayOutput[:200] + "... (已截断)"
					}
					// 【触发 Reporter】: 汇报工具物理执行的结果
					reporter.OnToolResult(ctx, call.Name, displayOutput, result.IsError)
				}

				observationMsgs[idx] = schema.Message{
					Role:       schema.RoleUser,
					Content:    result.Output,
					ToolCallID: call.ID,
				}
			}(i, toolCall)
		}

		wg.Wait()
		// 逐个将工具执行结果添加到上下文历史中
		for _, obs := range observationMsgs {
			contextHistory = append(contextHistory, obs)
		}
	}

	return nil
}
