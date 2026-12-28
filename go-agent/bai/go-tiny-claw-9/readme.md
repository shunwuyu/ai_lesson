# 飞书集成：打通真实世界，将 go-tiny-claw 接入飞书机器人的事件流

## 场景

```
线上系统突然爆出 502，运维老哥在飞书群里发了一句：“@机器人 帮我去这台机器上查一下 nginx 报错日志。”

CI/CD 流水线构建失败了，测试同学在群里吼了一句：“@机器人 帮我看看昨天的提交是不是破坏了什么配置？

当你允许 Agent 执行高危的 bash 命令时，你希望它在执行前能通过一张交互卡片弹到你的手机上，
等你点击“Approve（同意）”后它才真正动手。
```

都要求我们的驾驭工程（Harness Engineering）必须拥有一个极其灵活的“入口交互层”。

我们将打破终端的物理隔离。利用飞书官方的 Go SDK（oapi-sdk-go/v3），将 go-tiny-claw 从一个孤独的本地进程，进化为随时随地响应团队召唤的 ChatOps（对话驱动运维）机器人。

```go
go get github.com/larksuite/oapi-sdk-go/v3

```
引擎的核心循环（Main Loop）必须与输入输出（I/O）彻底解耦。

vi ~/.zshrc 
export DEEPSEEK_API_KEY=""
export FEISHU_APP_ID=""
export FEISHU_APP_SECRET=""
export ZHIPU_API_KEY=""

按`Win + S` 搜索并打开“编辑系统环境变量”
变量名`FEISHU_APP_ID` ，值`cli_xxxxxxxxxxxx`

依次点“确定”保存；必须关闭并重新打开所有终端和 IDE 后才会生效。

## ngrok 配置

ngrok 是一款内网穿透工具，用一条加密隧道把本机跑的服务临时映射到公网 HTTPS 地址，方便你调试 webhook、给外部演示本地页面或远程访问局域网应用。


