package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"go-tiny-claw-ch5/internal/schema"
	"log"
)

// BaseTool 是所有具体工具必须实现的通用接口
type BaseTool interface {
	// Name 返回工具的全局唯一名称 (大模型通过这个名字调用它)
	Name() string
	// Definition 返回用于提交给大模型的工具元信息和参数 JSON Schema
	Definition() schema.ToolDefinition
	// Execute 接收大模型吐出的 JSON 参数，执行具体业务逻辑
	Execute(ctx context.Context, args json.RawMessage) (string, error)
}

// Registry 定义了工具的注册与分发接口
// Registry 就像一个忠实的前台总机
// 只负责接线（接收 ToolCall），查黄页（找 tools map），
// 然后转接给具体的业务部门（具体工具的 Execute 方法）。
type Registry interface {
	// Register 挂载一个新的工具到系统中
	Register(tool BaseTool)
	// GetAvailableTools 返回当前系统挂载的所有工具的 Schema，供 Main Loop 交给 Provider
	GetAvailableTools() []schema.ToolDefinition
	// Execute 实际路由并执行模型请求的工具调用
	Execute(ctx context.Context, call schema.ToolCall) schema.ToolResult
}

// registryImpl 是 Registry 接口的默认实现
// **不暴露给外部调用者** ，仅用于内部使用
type registryImpl struct {
	// 使用map 以工具Name 作为key 进行快速O(1)路由查找
	tools map[string]BaseTool
}

// 构造函数
// 返回值是registryImpl 的指针类型，
// 实现 Registry 接口
func NewRegistry() Registry {
	return &registryImpl{
		tools: make(map[string]BaseTool),
	}
}

func (r *registryImpl) Register(tool BaseTool) {
	name := tool.Name()
	// `_` 代表忽略拿到的工具值
	// `exists` 是布尔，为 true 就说明这个名字在 map 里已经存在
	// ; 把**变量声明赋值**和 `if` 判断条件拆成前后两段
	// `if` 简短语句语法
	if _, exists := r.tools[name]; exists {
		log.Printf("[Registry] 工具 %s 已存在，跳重复挂载\n", name)
		return
	}
	r.tools[name] = tool
	log.Printf("[Registry] 成功挂载工具: %s\n", name)
}

func (r *registryImpl) GetAvailableTools() []schema.ToolDefinition {
	// 变量声明
	// `:=` 是函数内简写，省去 var 和类型，声明加赋值一步到位更简洁。
	// := 不可以用于函数外部
	var defs []schema.ToolDefinition
	// `range` 用来遍历数组、切片、map、通道等，依次产出索引 / 键和值。
	for _, tool := range r.tools {
		defs = append(defs, tool.Definition())
	}
	return defs
}

func (r *registryImpl) Execute(ctx context.Context, call schema.ToolCall) schema.ToolResult {
	tool, exists := r.tools[call.Name]

	if !exists {
		errMsg := fmt.Sprintf("Error: 系统中不存在名为%s 的工具。", call.Name)
		return schema.ToolResult{
			ToolCallID: call.ID,
			Output:     errMsg,
			IsError:    true,
		}
	}

	output, err := tool.Execute(ctx, call.Arguments)

	if err != nil {
		errMsg := fmt.Sprintf("Error executing %s: %v", call.Name, err)
		return schema.ToolResult{
			ToolCallID: call.ID,
			Output:     errMsg,
			IsError:    true,
		}
	}

	return schema.ToolResult{
		ToolCallID: call.ID,
		Output:     output,
		IsError:    false,
	}
}
