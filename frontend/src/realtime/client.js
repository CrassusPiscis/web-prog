export class RealtimeClient {
  constructor(onStatus, onEvent) {
    this.onStatus = onStatus;
    this.onEvent = onEvent;
    this.pending = new Map();
    this.stopped = false;
    this.retry = 1000;
  }
  async http(path, body) {
    const response = await fetch(`/realtime/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data?.error?.message || "Ошибка подключения");
    return data;
  }
  async connect() {
    if (this.stopped) return;
    this.onStatus("Подключение…");
    try {
      if (!globalThis.RTCPeerConnection)
        throw new Error("Браузер не поддерживает WebRTC");
      // Next.js refreshes HttpOnly cookies; no JWT is exposed to JavaScript.
      const auth = await fetch("/api/users/me", { cache: "no-store" });
      if (!auth.ok) throw new Error("Войдите заново для подключения");
      if (this.stopped) return;
      const pc = new RTCPeerConnection({ iceServers: [] });
      this.pc = pc;
      const channel = pc.createDataChannel("dormitory", { ordered: true });
      this.channel = channel;
      const timeout = setTimeout(
        () =>
          this.disconnected(
            "Не удалось установить WebRTC. Проверьте UDP и RTC_PUBLIC_IP.",
          ),
        30000,
      );
      this.connectionTimeout = timeout;
      channel.onopen = () => {
        if (this.stopped || this.pc !== pc) return;
        clearTimeout(timeout);
        this.retry = 1000;
        this.onStatus("Подключено · WebRTC");
        this.onEvent({ type: "connected" });
        this.heartbeat = setInterval(
          () =>
            this.keepAlive().catch(() =>
              this.disconnected("Соединение потеряно"),
            ),
          20000,
        );
      };
      channel.onmessage = ({ data }) => {
        let msg;
        try {
          msg = JSON.parse(data);
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const waiter = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(waiter.timer);
          if (msg.ok) waiter.resolve(msg.result);
          else waiter.reject(new Error(msg.error?.message || "Ошибка команды"));
        } else this.onEvent(msg);
      };
      channel.onclose = () => {
        if (this.pc === pc) this.disconnected("Соединение потеряно");
      };
      pc.onconnectionstatechange = () => {
        if (
          this.pc === pc &&
          ["failed", "disconnected"].includes(pc.connectionState)
        )
          this.disconnected("Соединение потеряно");
      };
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.iceGatheringState !== "complete")
        await new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Тайм-аут ICE")),
            10000,
          );
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete") {
              clearTimeout(timer);
              resolve();
            }
          };
        });
      if (this.stopped || this.pc !== pc) return;
      const answer = await this.http("offer", pc.localDescription);
      if (this.stopped || this.pc !== pc) {
        this.http("close", { id: answer.id }).catch(() => {});
        return;
      }
      this.sessionId = answer.id;
      await pc.setRemoteDescription({ type: answer.type, sdp: answer.sdp });
    } catch (error) {
      this.disconnected(error.message);
    }
  }
  request(type, payload = {}) {
    if (this.channel?.readyState !== "open")
      return Promise.reject(new Error("WebRTC ещё не подключён"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error("Нет ответа. Перед повтором импорта проверьте журнал."),
        );
      }, 45000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.channel.send(JSON.stringify({ id, type, payload }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  async keepAlive() {
    const response = await fetch("/api/users/me", { cache: "no-store" });
    if (!response.ok) throw new Error("Сессия истекла");
    await this.http("session", { id: this.sessionId });
    await this.request("ping");
  }
  disconnected(message) {
    this.cleanup();
    if (this.stopped) return;
    this.onStatus(`${message}. Повторное подключение…`);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, 15000);
  }
  cleanup() {
    clearInterval(this.heartbeat);
    clearTimeout(this.connectionTimeout);
    const pc = this.pc;
    this.pc = null;
    this.channel = null;
    pc?.close();
    if (this.sessionId)
      this.http("close", { id: this.sessionId }).catch(() => {});
    this.sessionId = null;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(
        new Error("Соединение закрыто. Проверьте результат в журнале."),
      );
    }
    this.pending.clear();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.cleanup();
  }
}

export function bytesToBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
