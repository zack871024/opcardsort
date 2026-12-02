import type {
  HardwareAck,
  HardwareCommandType,
  HardwareConnectionState,
  HardwareRouteStatus,
  HardwareTelemetryEvent,
  HardwareTransport,
  HardwareTransportKind,
  RouteCardCommand,
} from '../types/domain.ts';
import type { WebSerialNavigator, WebSerialPort } from '../types/web-serial.d.ts';

function makeEventId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getDefaultHardwareEndpoint(kind: HardwareTransportKind): string {
  if (typeof window === 'undefined') {
    return kind === 'websocket'
      ? 'ws://localhost:5173/api/hardware/ws'
      : 'http://localhost:5173/api/hardware';
  }
  if (kind === 'websocket') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/api/hardware/ws`;
  }
  if (kind === 'http') {
    return `${window.location.origin}/api/hardware`;
  }
  return '';
}

export function transportToRouteStatus(
  kind: HardwareTransportKind,
  ok: boolean
): HardwareRouteStatus {
  if (!ok) return 'error';
  if (kind === 'websocket') return 'ack-websocket';
  if (kind === 'http') return 'ack-http';
  if (kind === 'webserial') return 'ack-webserial';
  return 'ack-virtual';
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

class VirtualHardwareTransport implements HardwareTransport {
  readonly kind: HardwareTransportKind = 'virtual';
  readonly isSupported = true;
  private state: HardwareConnectionState = 'connected';
  private listeners = new Set<(event: HardwareTelemetryEvent) => void>();

  getState(): HardwareConnectionState {
    return this.state;
  }

  private emit(partial: Omit<HardwareTelemetryEvent, 'id' | 'transport' | 'ts'>): void {
    const evt: HardwareTelemetryEvent = {
      id: makeEventId(),
      transport: 'virtual',
      ts: Date.now(),
      ...partial,
    };
    for (const fn of this.listeners) fn(evt);
  }

  async connect(): Promise<void> {
    this.state = 'connected';
    this.emit({
      type: 'HELLO',
      message: 'Virtual chute simulator active (in-browser diverter ready)',
    });
  }

  async disconnect(): Promise<void> {
    this.state = 'disconnected';
    this.emit({ type: 'STATE_CHANGE', message: 'Virtual simulator paused' });
  }

  async routeCard(cmd: RouteCardCommand): Promise<HardwareAck> {
    if (!Number.isInteger(cmd.bin) || cmd.bin < 1) {
      const err = 'Invalid bin number: must be integer >= 1';
      this.emit({ type: 'ERROR', message: err });
      return {
        ok: false,
        cmd: 'ROUTE',
        transport: 'virtual',
        latencyMs: 0,
        ts: Date.now(),
        error: err,
      };
    }
    this.state = 'connected';
    this.emit({
      type: 'COMMAND_SENT',
      message: `SORT BIN:${cmd.bin} ID:${cmd.cardId} (${cmd.binLabel})`,
      bin: cmd.bin,
      cardId: cmd.cardId,
    });
    const latencyMs = 12;
    this.emit({
      type: 'ACK',
      message: `OK BIN:${cmd.bin} [Virtual Gate Diverter]`,
      bin: cmd.bin,
      cardId: cmd.cardId,
      latencyMs,
    });
    return {
      ok: true,
      cmd: 'ROUTE',
      transport: 'virtual',
      bin: cmd.bin,
      cardId: cmd.cardId,
      latencyMs,
      ts: Date.now(),
      rawResponse: `OK BIN:${cmd.bin}`,
    };
  }

  private async runSimpleCmd(cmd: HardwareCommandType, reply: string): Promise<HardwareAck> {
    this.emit({ type: 'COMMAND_SENT', message: cmd });
    this.emit({ type: 'ACK', message: reply, latencyMs: 6 });
    return {
      ok: true,
      cmd,
      transport: 'virtual',
      latencyMs: 6,
      ts: Date.now(),
      rawResponse: reply,
    };
  }

  home(): Promise<HardwareAck> {
    return this.runSimpleCmd('HOME', 'OK HOME BIN:1');
  }

  feed(): Promise<HardwareAck> {
    return this.runSimpleCmd('FEED', 'OK FEED (280ms pulse)');
  }

  ping(): Promise<HardwareAck> {
    return this.runSimpleCmd('PING', 'PONG (virtual)');
  }

  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

class HttpHardwareTransport implements HardwareTransport {
  readonly kind: HardwareTransportKind = 'http';
  readonly isSupported = true;
  private state: HardwareConnectionState = 'disconnected';
  private baseUrl: string = getDefaultHardwareEndpoint('http');
  private listeners = new Set<(event: HardwareTelemetryEvent) => void>();

  getState(): HardwareConnectionState {
    return this.state;
  }

  private emit(partial: Omit<HardwareTelemetryEvent, 'id' | 'transport' | 'ts'>): void {
    const evt: HardwareTelemetryEvent = {
      id: makeEventId(),
      transport: 'http',
      ts: Date.now(),
      ...partial,
    };
    for (const fn of this.listeners) fn(evt);
  }

  private normalizeBase(endpointUrl?: string): string {
    const raw = (endpointUrl || this.baseUrl || getDefaultHardwareEndpoint('http')).trim();
    return raw.replace(/\/route\/?$/, '').replace(/\/status\/?$/, '').replace(/\/$/, '');
  }

  async connect(endpointUrl?: string): Promise<void> {
    this.baseUrl = this.normalizeBase(endpointUrl);
    this.state = 'connecting';
    this.emit({ type: 'STATE_CHANGE', message: `Probing HTTP bridge ${this.baseUrl}/status` });
    const t0 = performance.now();
    try {
      const res = await fetch(`${this.baseUrl}/status`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Record<string, unknown>;
      this.state = 'connected';
      this.emit({
        type: 'HELLO',
        message: `Connected to ${String(json.bridge ?? 'HTTP hardware bridge')}`,
        latencyMs: Math.round(performance.now() - t0),
      });
    } catch (err) {
      this.state = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'ERROR', message: `HTTP connect failed: ${msg}` });
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    this.state = 'disconnected';
    this.emit({ type: 'STATE_CHANGE', message: 'HTTP transport disconnected' });
  }

  private async postPayload(
    cmd: HardwareCommandType,
    payload: Record<string, unknown>
  ): Promise<HardwareAck> {
    const t0 = performance.now();
    this.emit({
      type: 'COMMAND_SENT',
      message: `POST ${this.baseUrl}/route ${JSON.stringify(payload)}`,
      bin: typeof payload.bin === 'number' ? payload.bin : undefined,
      cardId: typeof payload.cardId === 'string' ? payload.cardId : undefined,
    });
    try {
      const res = await fetch(`${this.baseUrl}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd, ...payload }),
      });
      const latencyMs = Math.round(performance.now() - t0);
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        const errMsg = String(data.error ?? `HTTP ${res.status}`);
        this.emit({ type: 'ERROR', message: errMsg, latencyMs });
        return {
          ok: false,
          cmd,
          transport: 'http',
          latencyMs,
          ts: Date.now(),
          error: errMsg,
        };
      }
      this.state = 'connected';
      this.emit({
        type: 'ACK',
        message: `HTTP ACK ${cmd}${payload.bin ? ` BIN:${String(payload.bin)}` : ''}`,
        bin: typeof payload.bin === 'number' ? payload.bin : undefined,
        cardId: typeof payload.cardId === 'string' ? payload.cardId : undefined,
        latencyMs,
      });
      return {
        ok: true,
        cmd,
        transport: 'http',
        bin: typeof payload.bin === 'number' ? payload.bin : undefined,
        cardId: typeof payload.cardId === 'string' ? payload.cardId : undefined,
        latencyMs,
        ts: Date.now(),
        rawResponse: JSON.stringify(data),
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      const msg = err instanceof Error ? err.message : String(err);
      this.state = 'error';
      this.emit({ type: 'ERROR', message: `HTTP error: ${msg}`, latencyMs });
      return {
        ok: false,
        cmd,
        transport: 'http',
        latencyMs,
        ts: Date.now(),
        error: msg,
      };
    }
  }

  routeCard(cmd: RouteCardCommand): Promise<HardwareAck> {
    if (!Number.isInteger(cmd.bin) || cmd.bin < 1) {
      return Promise.resolve({
        ok: false,
        cmd: 'ROUTE',
        transport: 'http',
        latencyMs: 0,
        ts: Date.now(),
        error: 'bin must be integer >= 1',
      });
    }
    return this.postPayload('ROUTE', {
      bin: cmd.bin,
      binLabel: cmd.binLabel,
      cardId: cmd.cardId,
    });
  }

  home(): Promise<HardwareAck> {
    return this.postPayload('HOME', {});
  }

  feed(): Promise<HardwareAck> {
    return this.postPayload('FEED', {});
  }

  ping(): Promise<HardwareAck> {
    return this.postPayload('PING', {});
  }

  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

class WebSocketHardwareTransport implements HardwareTransport {
  readonly kind: HardwareTransportKind = 'websocket';
  readonly isSupported = typeof WebSocket !== 'undefined';
  private state: HardwareConnectionState = 'disconnected';
  private ws: WebSocket | null = null;
  private endpoint: string = getDefaultHardwareEndpoint('websocket');
  private listeners = new Set<(event: HardwareTelemetryEvent) => void>();

  getState(): HardwareConnectionState {
    return this.state;
  }

  private emit(partial: Omit<HardwareTelemetryEvent, 'id' | 'transport' | 'ts'>): void {
    const evt: HardwareTelemetryEvent = {
      id: makeEventId(),
      transport: 'websocket',
      ts: Date.now(),
      ...partial,
    };
    for (const fn of this.listeners) fn(evt);
  }

  async connect(endpointUrl?: string): Promise<void> {
    await this.disconnect();
    this.endpoint = (endpointUrl || this.endpoint || getDefaultHardwareEndpoint('websocket')).trim();
    this.state = 'connecting';
    this.emit({ type: 'STATE_CHANGE', message: `Connecting WebSocket ${this.endpoint}` });

    await new Promise<void>((resolve, reject) => {
      const sock = new WebSocket(this.endpoint);
      const timeout = setTimeout(() => {
        sock.close();
        reject(new Error('WebSocket connection timeout'));
      }, 5000);

      sock.onopen = () => {
        clearTimeout(timeout);
        this.ws = sock;
        this.state = 'connected';
        this.emit({ type: 'STATE_CHANGE', message: `WebSocket open: ${this.endpoint}` });
        resolve();
      };

      sock.onmessage = (ev) => {
        const raw = String(ev.data);
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed.type === 'HELLO') {
            this.emit({
              type: 'HELLO',
              message: `Bridge ready: ${String(parsed.bridge ?? 'ws-bridge')}`,
            });
          } else if (parsed.type === 'ACK') {
            this.emit({
              type: 'ACK',
              message: `WS ACK ${String(parsed.cmd ?? '')}${parsed.bin ? ` BIN:${String(parsed.bin)}` : ''}`,
              bin: typeof parsed.bin === 'number' ? parsed.bin : undefined,
              cardId: typeof parsed.cardId === 'string' ? parsed.cardId : undefined,
              latencyMs: typeof parsed.latencyMs === 'number' ? parsed.latencyMs : undefined,
            });
          } else if (parsed.type === 'ERROR') {
            this.emit({
              type: 'ERROR',
              message: `WS bridge error: ${String(parsed.message ?? raw)}`,
            });
          }
        } catch {
          this.emit({ type: 'ACK', message: raw });
        }
      };

      sock.onerror = () => {
        clearTimeout(timeout);
        this.state = 'error';
        this.emit({ type: 'ERROR', message: 'WebSocket transport error' });
        reject(new Error('WebSocket connection failed'));
      };

      sock.onclose = () => {
        if (this.ws === sock) {
          this.ws = null;
          this.state = 'disconnected';
          this.emit({ type: 'STATE_CHANGE', message: 'WebSocket closed' });
        }
      };
    });
  }

  async disconnect(): Promise<void> {
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      s.close();
    }
    this.state = 'disconnected';
  }

  private async sendJson(
    cmd: HardwareCommandType,
    extra: Record<string, unknown> = {}
  ): Promise<HardwareAck> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        ok: false,
        cmd,
        transport: 'websocket',
        latencyMs: 0,
        ts: Date.now(),
        error: 'WebSocket not connected',
      };
    }
    const payload = { cmd, ...extra, ts: Date.now() };
    const t0 = performance.now();
    this.emit({
      type: 'COMMAND_SENT',
      message: `WS -> ${JSON.stringify(payload)}`,
      bin: typeof extra.bin === 'number' ? extra.bin : undefined,
      cardId: typeof extra.cardId === 'string' ? extra.cardId : undefined,
    });
    this.ws.send(JSON.stringify(payload));
    return {
      ok: true,
      cmd,
      transport: 'websocket',
      bin: typeof extra.bin === 'number' ? extra.bin : undefined,
      cardId: typeof extra.cardId === 'string' ? extra.cardId : undefined,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      ts: Date.now(),
    };
  }

  routeCard(cmd: RouteCardCommand): Promise<HardwareAck> {
    if (!Number.isInteger(cmd.bin) || cmd.bin < 1) {
      return Promise.resolve({
        ok: false,
        cmd: 'ROUTE',
        transport: 'websocket',
        latencyMs: 0,
        ts: Date.now(),
        error: 'bin must be integer >= 1',
      });
    }
    return this.sendJson('ROUTE', {
      bin: cmd.bin,
      binLabel: cmd.binLabel,
      cardId: cmd.cardId,
    });
  }

  home(): Promise<HardwareAck> {
    return this.sendJson('HOME');
  }

  feed(): Promise<HardwareAck> {
    return this.sendJson('FEED');
  }

  ping(): Promise<HardwareAck> {
    return this.sendJson('PING');
  }

  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

class WebSerialHardwareTransport implements HardwareTransport {
  readonly kind: HardwareTransportKind = 'webserial';
  readonly isSupported = isWebSerialSupported();
  private state: HardwareConnectionState = 'disconnected';
  private port: WebSerialPort | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private listeners = new Set<(event: HardwareTelemetryEvent) => void>();

  getState(): HardwareConnectionState {
    return this.state;
  }

  private emit(partial: Omit<HardwareTelemetryEvent, 'id' | 'transport' | 'ts'>): void {
    const evt: HardwareTelemetryEvent = {
      id: makeEventId(),
      transport: 'webserial',
      ts: Date.now(),
      ...partial,
    };
    for (const fn of this.listeners) fn(evt);
  }

  async connect(): Promise<void> {
    await this.disconnect();
    const nav = navigator as unknown as { serial?: WebSerialNavigator };
    if (!nav.serial) {
      this.state = 'error';
      const msg = 'Web Serial requires Chrome/Edge on Desktop or Android OTG';
      this.emit({ type: 'ERROR', message: msg });
      throw new Error(msg);
    }
    this.state = 'connecting';
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 115200 });
      this.port = port;
      this.writer = port.writable?.getWriter() ?? null;
      this.state = 'connected';
      this.emit({
        type: 'HELLO',
        message: 'USB Serial connected @ 115200 baud (OPCardSort FW)',
      });
      void this.pumpSerialReader();
    } catch (err) {
      this.state = 'error';
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'ERROR', message: `Serial open failed: ${msg}` });
      throw err;
    }
  }

  private async pumpSerialReader(): Promise<void> {
    if (!this.port?.readable) return;
    this.reader = this.port.readable.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) {
            this.emit({ type: 'ACK', message: `MCU <- ${line}` });
          }
        }
      }
    } catch {
      // Port closed
    }
  }

  async disconnect(): Promise<void> {
    try {
      await this.reader?.cancel();
    } catch {
      // Ignore
    }
    try {
      this.writer?.releaseLock();
      await this.port?.close();
    } catch {
      // Ignore
    }
    this.reader = null;
    this.writer = null;
    this.port = null;
    this.state = 'disconnected';
  }

  private async writeLine(
    cmd: HardwareCommandType,
    asciiLine: string,
    meta: { bin?: number; cardId?: string } = {}
  ): Promise<HardwareAck> {
    if (!this.writer || this.state !== 'connected') {
      return {
        ok: false,
        cmd,
        transport: 'webserial',
        latencyMs: 0,
        ts: Date.now(),
        error: 'USB Serial port not connected',
      };
    }
    const t0 = performance.now();
    this.emit({
      type: 'COMMAND_SENT',
      message: `MCU -> ${asciiLine.trim()}`,
      ...meta,
    });
    await this.writer.write(new TextEncoder().encode(asciiLine));
    return {
      ok: true,
      cmd,
      transport: 'webserial',
      ...meta,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      ts: Date.now(),
    };
  }

  routeCard(cmd: RouteCardCommand): Promise<HardwareAck> {
    if (!Number.isInteger(cmd.bin) || cmd.bin < 1) {
      return Promise.resolve({
        ok: false,
        cmd: 'ROUTE',
        transport: 'webserial',
        latencyMs: 0,
        ts: Date.now(),
        error: 'bin must be integer >= 1',
      });
    }
    return this.writeLine('ROUTE', `SORT BIN:${cmd.bin} ID:${cmd.cardId}\n`, {
      bin: cmd.bin,
      cardId: cmd.cardId,
    });
  }

  home(): Promise<HardwareAck> {
    return this.writeLine('HOME', 'HOME\n');
  }

  feed(): Promise<HardwareAck> {
    return this.writeLine('FEED', 'FEED\n');
  }

  ping(): Promise<HardwareAck> {
    return this.writeLine('PING', 'PING\n');
  }

  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export class HardwareController {
  private transports: Record<HardwareTransportKind, HardwareTransport>;
  private activeKind: HardwareTransportKind = 'virtual';
  private listeners = new Set<(event: HardwareTelemetryEvent) => void>();

  constructor() {
    this.transports = {
      virtual: new VirtualHardwareTransport(),
      websocket: new WebSocketHardwareTransport(),
      http: new HttpHardwareTransport(),
      webserial: new WebSerialHardwareTransport(),
    };

    for (const transport of Object.values(this.transports)) {
      transport.subscribe((evt) => {
        for (const listener of this.listeners) listener(evt);
      });
    }
  }

  getActiveKind(): HardwareTransportKind {
    return this.activeKind;
  }

  getActiveTransport(): HardwareTransport {
    return this.transports[this.activeKind];
  }

  getState(): HardwareConnectionState {
    return this.transports[this.activeKind].getState();
  }

  async setTransport(kind: HardwareTransportKind, endpointUrl?: string): Promise<void> {
    if (this.activeKind !== kind && this.activeKind !== 'virtual') {
      await this.transports[this.activeKind].disconnect().catch(() => {});
    }
    this.activeKind = kind;
    if (kind === 'virtual') {
      await this.transports.virtual.connect();
    } else if (endpointUrl) {
      await this.transports[kind].connect(endpointUrl);
    }
  }

  connect(endpointUrl?: string): Promise<void> {
    return this.transports[this.activeKind].connect(endpointUrl);
  }

  disconnect(): Promise<void> {
    return this.transports[this.activeKind].disconnect();
  }

  routeCard(cmd: RouteCardCommand): Promise<HardwareAck> {
    return this.transports[this.activeKind].routeCard(cmd);
  }

  home(): Promise<HardwareAck> {
    return this.transports[this.activeKind].home();
  }

  feed(): Promise<HardwareAck> {
    return this.transports[this.activeKind].feed();
  }

  ping(): Promise<HardwareAck> {
    return this.transports[this.activeKind].ping();
  }

  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
