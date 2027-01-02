# 提示词组装：告别面条代码，动态加载 AGENTS.md 与外挂 Skills

真实的、带有团队规范的业务任务

“帮我写一个 HTTP 接口，并提交代码”

你可能会大失所望：它可能用标准库 net/http 写了接口，而你们团队规定必须用 Gin 框架；

它可能直接用 git commit -m "update" 提交了代码，而你们要求必须带有 feat:

**Conventional Commits（规范提交）** 里的提交类型标记等 commit log 规范前缀

`feat:` 新增功能
`fix:` 修复 bug
`docs:` 文档修改
`refactor:` 重构
`style:` 格式调整
`test:` 新增 / 修改测试
`chore:` 构建、工具、依赖等杂项

因为直到目前为止，我们 go-tiny-claw 引擎的“出厂设置（System Prompt）”依然是一段极其简陋的硬编码：
```
You are go-tiny-claw, an expert coding assistant. You have full access to tools in the workspace.
```

为了让 Agent 变聪明、懂规矩，很多开发者会陷入一个误区：开始在代码里疯狂堆砌提示词。把团队的架构规范、Git 提交流程、数据库命名规范一股脑地塞进一个巨大的字符串变量里。

在驾驭工程（Harness Engineering）中，这种做法被称为制造 “面条提示词（Spaghetti Prompt）”，它必然会导致严重的上下文膨胀（Context Bloat）。

今天，我们将正式踏入专栏的第三大模块：上下文工程体系（Context Engineering）。我们将学习顶级开源引擎 OpenClaw 的极简架构哲学，摒弃死板的硬编码，用 Go 语言实现一个模块化、可按需动态加载的 **Prompt Composer（提示词组装器）**，并原生支持业界最新的 Agent Skills 标准规范。

## 认知重塑：Prompt 不是字符串，而是“操作系统内核”

在传统的开发思维里，Prompt 往往被视为发给 API 的一个文本常量。
但在工业级 Harness 驾驭工程中，System Prompt 被视为大模型运行时的操作系统内核（Kernel），
它必须是模块化“编译”和“动态链接”的。

如果当前的运行目录（Workspace）不是一个 Git 仓库，为什么要把长达 500 Token 的“Git 提交流程规范”塞给大模型？如果用户只是问今天的天气，为什么要把项目的微服务架构图告诉它？

冗长的无关信息不仅白白消耗高昂的 API Token 费用，更会严重稀释大模型的注意力，导致它在真正关键的指令上发生幻觉。

顶级引擎（如 OpenClaw）给出了一个极其优雅的分层加载策略：

1. ** 极简内核（Minimal Core）** ：引擎代码里只硬编码最基础的身份认知、交互模式，通常不到 1000 Tokens。

2. 工作区守则（AGENTS.md）：状态外部化。引擎会去读取用户工作区根目录下的 AGENTS.md 文件。这个文件由人类维护，声明当前项目的专属架构和规范。

3. 技能外挂（Skills）：特定领域的知识包（SOP）。它们以独立的目录和文件形式存在，按需提供给智能体。
**SOP：Standard Operating Procedure，标准作业程序 / 标准操作程序**

## 揭秘 Agent Skills 规范：让大模型掌握专业 SOP

在上面的架构中，AGENTS.md 解决的是“当前项目是什么样”的问题，而 Skills（技能）解决的则是“特定任务该怎么做”的问题。

过去，开发者喜欢随便写个 Markdown 文件扔给大模型。但随着驾驭工程的发展，业界逐渐沉淀出了一套开放、轻量级的标准规范，例如 Anthropic 推出的开放规范 Agent Skills (agentskills.io)。

将一项技能封装为一个独立的文件夹，并通过 SKILL.md 结合 YAML 前言（Frontmatter）进行标准化描述。

它完美契合了驾驭工程中“渐进式暴露（Progressive Disclosure）”的上下文管理哲学：

