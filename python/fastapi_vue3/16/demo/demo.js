class WSHeart {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.pingTimer = null;    // 定时发ping
    this.pongTimer = null;    // 等待pong超时
    this.lockReconnect = false;
    this.pingInterval = 25000; // 25s发ping
    this.pongWait = 5000;      // 等5s没pong就断
    this.connect();
  }

  connect() {
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => this.startHeartbeat();

    this.ws.onmessage = (e) => {
      // 收到任何消息，重置pong超时
      this.resetPongTimer();
      if (e.data === 'pong') return;
      console.log('业务消息：', e.data);
    }

    this.ws.onclose = () => this.reconnect();
    this.ws.onerror = () => this.reconnect();
  }

  startHeartbeat() {
    this.clearTimer();
    this.pingTimer = setInterval(() => {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send('ping');
        // 发完ping开始倒计时等pong
        this.pongTimer = setTimeout(() => {
          console.log('pong超时，断开连接');
          this.ws.close();
        }, this.pongWait)
      }
    }, this.pingInterval)
  }

  resetPongTimer() {
    clearTimeout(this.pongTimer);
  }

  clearTimer() {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
  }

  reconnect() {
    if (this.lockReconnect) return;
    this.lockReconnect = true;
    this.clearTimer();
    // 简单重连，进阶可以改成指数退避
    setTimeout(() => {
      this.connect();
      this.lockReconnect = false;
    }, 3000)
  }
}

// 使用
const ws = new WSHeart('ws://xxx');
