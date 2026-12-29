// Thin WebSocket transport with reconnect-free, event-based dispatch.
export class Net {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.ws = null;
    this.connected = false;
    this.queue = [];
    this.pingTimer = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      let settled = false;
      ws.onopen = () => {
        this.connected = true;
        for (const m of this.queue) ws.send(JSON.stringify(m));
        this.queue = [];
        settled = true;
        this.handlers.open?.();
        resolve();
      };
      ws.onerror = () => {
        if (!settled) { settled = true; reject(new Error('Could not reach the game server.')); }
      };
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false;
        clearInterval(this.pingTimer);
        if (!settled) { settled = true; reject(new Error('Connection closed.')); }
        if (was) this.handlers.close?.();
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (!msg || !msg.t) return;
        if (msg.t === 'pong') { this.handlers.pong?.(msg); return; }
        if (msg.t === 'hello') { this.handlers.hello?.(msg); return; }
        this.handlers[msg.t]?.(msg);
        this.handlers.any?.(msg);
      };
    });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
    else if (obj.t !== 'ping') this.queue.push(obj);
  }

  close() {
    clearInterval(this.pingTimer);
    if (this.ws) { try { this.ws.onclose = null; this.ws.close(); } catch { /* ignore */ } }
    this.connected = false;
  }
}
