import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import amqp, {
  // AMQP 连接管理器
  AmqpConnectionManager,
  // AMQP 通道包装器
  ChannelWrapper,
} from 'amqp-connection-manager';
import { ConfigService } from '@nestjs/config';
import { 
  // 确认模式通道
  ConfirmChannel, 
  // 消费消息类型
  ConsumeMessage 
} from 'amqplib';
import {
  RAG_REINDEX_EXCHANGE,
  RAG_REINDEX_QUEUE,
  RAG_RK_BY_IDS,
  RAG_RK_DELETE,
  SEARCH_INDEX_EXCHANGE,
  SEARCH_INDEX_QUEUE,
  SEARCH_RK_INDEX,
  SEARCH_RK_DELETE,
  KG_GRAPH_EXCHANGE,
  KG_GRAPH_QUEUE,
  KG_RK_BUILD_BY_IDS,
  KG_RK_DELETE,
} from './mq.constants';

export type MessageHandler = (msg: ConsumeMessage) => Promise<void> | void;


@Injectable()
export class RabbitMqService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqService.name);
  // AMQP 连接管理器
  private connection: AmqpConnectionManager | null = null;
  // AMQP 通道包装器
  private channel: ChannelWrapper | null = null;
  private readonly enabled: boolean;
  private readonly handlers = new Map<string, MessageHandler>();

  constructor(private readonly config: ConfigService) {
    this.enabled =
      this.config.get<string>('RABBITMQ_ENABLED', 'true') !== 'false';
  }
  // NestJS 启动时自动调用，用于建立 MQ 连接和初始化拓扑。
  async onModuleInit() {
    if (!this.enabled) {
      this.logger.warn('RabbitMQ 已禁用（RABBITMQ_ENABLED=false）');
      return;
    }

    const url = this.config.get<string>(
      'RABBITMQ_URL',
      'amqp://guest:guest@localhost:5672',
    );
    // 报错日志里要打印连接地址，先脱敏掉密码，避免账号密码泄露到日志里。
    const safeUrl = this.redactAmqpUrl(url);
    const timeoutMs = Number(
      this.config.get<string>('RABBITMQ_CONNECT_TIMEOUT_MS', '15000'),
    );
    this.logger.log(`正在连接 RabbitMQ：${safeUrl}（超时 ${timeoutMs}ms）`);
    // 创建连接管理器
    this.connection = amqp.connect([url]);
    this.connection.on('connect', (arg) => {
      // arg 是连接对象，包含连接地址、用户名、密码等信息。
      // 排除null 
      const connectedUrl =
        typeof arg === 'object' && arg && 'url' in arg
          ? String((arg as { url?: string }).url ?? url)
          : url;
      // 脱敏
      this.logger.log(`RabbitMQ 已连接：${this.redactAmqpUrl(connectedUrl)}`);
    });
    this.connection.on('disconnect', (err) =>
      this.logger.warn(
        `RabbitMQ 断开：${this.errorMessage(err?.err ?? err)}`,
      ),
    );
    this.connection.on('connectFailed', (err) =>
      this.logger.error(
        `RabbitMQ 连接失败：${this.errorMessage(err?.err ?? err)}（url=${safeUrl}）`,
      ),
    );
    // 创建通道包装器
    // 确认模式通道
    // JSON 编码/解码
    this.channel = this.connection.createChannel({
      json: true,
      setup: async (ch: ConfirmChannel) => {
        this.logger.log('RabbitMQ channel setup：声明拓扑并绑定消费者');
        // Topology 拓扑 
        await this.assertTopology(ch);
        // 绑定消费者
        await this.bindConsumers(ch);
      },
    });

  }
  async onModuleDestroy() {
    await this.channel?.close();
    await this.connection?.close();
  }

  async publish(
    exchange: string,
    routingKey: string,
    payload: unknown,
  ): Promise<boolean> {
    if (!this.enabled || !this.channel) {
      this.logger.warn(
        `跳过发消息（MQ 不可用）：exchange=${exchange}, rk=${routingKey}`,
      );
      return false;
    }

    try {
      await this.channel.publish(exchange, routingKey, payload, {
        contentType: 'application/json',
        persistent: true,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `发消息失败：exchange=${exchange}, rk=${routingKey}, error=${message}`,
      );
      return false;
    }
  }

  /** 日志里隐藏 AMQP 密码 */
  private redactAmqpUrl(url: string) {
    // 匹配 URL 里 `//` 之后、`@` 之前的用户名和密码部分，捕获账号、密码两组。
    return url.replace(/\/\/([^:/@]+):([^@]+)@/, '//$1:***@');
  }

  /** 注册队列消费者（在模块 init 前/后均可；连接就绪后生效） */
  registerHandler(queue: string, handler: MessageHandler) {
    this.handlers.set(queue, handler);
  }

  private errorMessage(error: unknown) {
    if (error instanceof Error) return error.message;
    if (
      typeof error === 'object' &&
      error &&
      'message' in error &&
      typeof (error as { message: unknown }).message === 'string'
    ) {
      return (error as { message: string }).message;
    }
    return String(error ?? 'unknown');
  }
  // 声明拓扑
  // 确保交换机和队列存在
  private async assertTopology(ch: ConfirmChannel) {
    // topic 比 direct 交换机更灵活，支持模式匹配。
    // rag、es、neo4j 三条业务线各配一个 topic 交换机：精确路由照干，
    // 还支持 rag.* 模式匹配，一条队列能接多种消息，扩展余地大。
    // rag.reindex.by_ids 和 rag.reindex.delete 两条精确键。
    // 改成绑 rag.reindex.* 一个就行，重建、删除全接住

    await ch.assertExchange(RAG_REINDEX_EXCHANGE, 'topic', { durable: true });
    await ch.assertQueue(RAG_REINDEX_QUEUE, { durable: true });
    await ch.bindQueue(RAG_REINDEX_QUEUE, RAG_REINDEX_EXCHANGE, RAG_RK_BY_IDS);
    await ch.bindQueue(RAG_REINDEX_QUEUE, RAG_REINDEX_EXCHANGE, RAG_RK_DELETE);

    await ch.assertExchange(SEARCH_INDEX_EXCHANGE, 'topic', { durable: true });
    await ch.assertQueue(SEARCH_INDEX_QUEUE, { durable: true });
    await ch.bindQueue(
      SEARCH_INDEX_QUEUE,
      SEARCH_INDEX_EXCHANGE,
      SEARCH_RK_INDEX,
    );
    await ch.bindQueue(
      SEARCH_INDEX_QUEUE,
      SEARCH_INDEX_EXCHANGE,
      SEARCH_RK_DELETE,
    );
    // knowledge graph
    await ch.assertExchange(KG_GRAPH_EXCHANGE, 'topic', { durable: true });
    await ch.assertQueue(KG_GRAPH_QUEUE, { durable: true });
    await ch.bindQueue(KG_GRAPH_QUEUE, KG_GRAPH_EXCHANGE, KG_RK_BUILD_BY_IDS);
    await ch.bindQueue(KG_GRAPH_QUEUE, KG_GRAPH_EXCHANGE, KG_RK_DELETE);

    this.logger.log('RabbitMQ 拓扑已声明（RAG + Search + KG）');
  }

  private async bindConsumers(ch: ConfirmChannel) {
    // 遍历注册表
    // 之前 registerHandler 把 队列名 → 回调函数 存进了 handlers Map，
    // 这里逐个拿出来。比如 kh.rag.reindex.queue → handleRag。
    for (const [queue, handler] of this.handlers.entries()) {
      // 订阅队列消息 这是事件驱动的
      await ch.consume(queue, async (msg) => {
        if (!msg) return;
        try {
          // 处理消息
          await handler(msg);
          // 确认消息处理完成
          // ack 是告诉 MQ"这条我处理好了，可以从队列删掉了"。
          // 不 ack 的话消息会一直留在队列里。
          ch.ack(msg);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`消费失败 queue=${queue}: ${message}`);
          // 消息处理失败，拒绝消息
          ch.nack(msg, false, false);
        }
      });
      this.logger.log(`已注册消费者：${queue}`);
    }
  }
}