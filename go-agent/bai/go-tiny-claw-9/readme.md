# go-tiny-claw

用 Go 从零实现的极简 Coding Agent。核心循环（Main Loop）与 I/O 彻底解耦，
并通过飞书机器人接入 ChatOps（对话驱动运维）场景——随时随地响应团队召唤。

## 场景

> 线上系统突然爆出 502，运维老哥在飞书群里发了一句："@机器人 帮我去这台机器上查一下 nginx 报错日志。"
>
> CI/CD 流水线构建失败了，测试同学在群里吼了一句："@机器人 帮我看看昨天的提交是不是破坏了什么配置？"

## 功能

- **Agent 引擎**：支持慢思考（Thinking）、多轮工具调用的主循环
- **LLM Provider**：智谱 GLM（默认 `glm-5.3-flash`），预留 OpenAI / Anthropic 接口
- **内置工具**：`read_file` / `write_file` / `edit_file` / `bash`，均限定在工作目录内
- **飞书接入**：基于官方 SDK `larksuite/oapi-sdk-go/v3`，实时回报思考进度、工具调用与执行结果

## 项目结构

```
cmd/claw/           入口：装配引擎 + 飞书 Bot + HTTP 服务
internal/engine/    Agent 主循环 & Reporter 接口
internal/feishu/    飞书事件调度、消息收发
internal/provider/  LLM Provider 抽象与实现
internal/schema/    消息结构定义
internal/tools/     工具注册表与实现
```

## 快速开始

### 1. 配置环境变量

项目通过 `godotenv` 自动加载根目录 `.env` 文件，也可以直接用系统环境变量：

```bash
# .env
ZHIPU_API_KEY=            # 必填，缺失时启动即退出
FEISHU_APP_ID=cli_xxxx    # 必填
FEISHU_APP_SECRET=        # 必填
FEISHU_ENCRYPT_KEY=       # 飞书事件订阅加密密钥
FEISHU_VERIFY_TOKEN=      # 飞书事件订阅校验 Token
```

- **macOS / Linux**：写入 `~/.zshrc` 后 `export`，或直接写在项目根目录 `.env`
- **Windows**：按 `Win + S` 搜索"编辑系统环境变量"添加，保存后必须**重启所有终端和 IDE** 才生效

### 2. 启动服务

```bash
go mod download
go run ./cmd/claw
```

服务监听 `:48080`，事件回调路径为 `/webhook/event`。

### 3. 飞书回调与内网穿透

飞书开放平台要求公网可达的 HTTPS 回调地址。本地调试用 [ngrok](https://ngrok.com/)
——它用一条加密隧道把本机服务临时映射到公网 HTTPS 地址：

```bash
ngrok http 48080
```

把生成的 `https://xxx.ngrok-free.app/webhook/event` 填入飞书开放平台的
**事件订阅** 请求地址，并订阅「接收消息 `im.message.receive_v1`」事件。

## 使用

在飞书里私聊机器人（或群里 @机器人）发消息，它会实时回报：

| 消息 | 含义 |
|---|---|
| 🤔 模型正在慢思考 | 正在推理 |
| 🛠️ 正在执行工具 | 工具名 + 参数 |
| ✅ / ⚠️ | 工具执行成功 / 报错 |
| 普通文本 | Agent 的最终回答 |

## 排查：502 Bad Gateway

链路是：飞书 → 公网回调 → ngrok → 本机 `:48080`。

502 表示请求到达了网关，但后端没有返回合法响应。如果 go 进程直接 crash 退出，
ngrok/Nginx 连过去接不到正常 HTTP 回复，就会返回 502。此时检查本地进程日志即可。


## ngrok 
ngrok 就是把你本地电脑上跑的服务，临时暴露到公网，让外面的人也能访问。

https://ngrok.com/download 

https://dashboard.ngrok.com/authtokens 获取 ngrok 认证令牌

ngrok auth 

ngrok config add-authtoken <token>

ngrok http 48080

## 飞书集成

1. 飞书开发者后台创建一个企业自建应用 
2. 添加机器人应用能力
3. 在权限管理中， 
  应用身份权限、用户身份权限 消息与群组的都勾选
4. 在凭证与基础信息中获取 App ID, App Secret 
在“事件与回调”的“加密策略”下获取 Encrypt Key 和 Verification Token
5. 回调配置
6. 事件配置