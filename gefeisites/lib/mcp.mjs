export class McpClient {
  constructor(endpoint, token, fetcher = fetch) {
    this.endpoint = new URL(endpoint);
    if (this.endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(this.endpoint.hostname)) throw new Error('Use HTTPS for the MCP endpoint');
    this.token = token;
    this.fetcher = fetcher;
    this.nextId = 1;
  }

  async request(method, params, notification = false) {
    const id = notification ? undefined : this.nextId++;
    const response = await this.fetcher(this.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${this.token}`, 'MCP-Protocol-Version': this.protocol || '2024-11-05',
        ...(this.session ? { 'Mcp-Session-Id': this.session } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params }),
    });
    if (!response.ok) throw new Error(`MCP ${method} returned HTTP ${response.status}`);
    this.session = response.headers.get('mcp-session-id') || this.session;
    if (notification) return;
    const text = await response.text();
    let message;
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      const packets = text.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')).filter(Boolean);
      message = packets.map((packet) => JSON.parse(packet)).find((packet) => packet.id === id);
    } else message = JSON.parse(text);
    if (!message || message.id !== id) throw new Error(`MCP ${method} returned no matching response`);
    if (message.error) throw new Error(`MCP ${method} failed ${message.error.message}`);
    return message.result;
  }

  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: 'gamewike-gefei-template', version: '1.0.0' },
    });
    this.protocol = result.protocolVersion;
    await this.request('notifications/initialized', {}, true);
  }

  async call(name, args) {
    const result = await this.request('tools/call', { name, arguments: args });
    const text = (result.content || []).filter((item) => item.type === 'text').map((item) => item.text).join('\n');
    let data = result.structuredContent;
    if (!data) {
      try { data = JSON.parse(text); } catch { data = { text }; }
    }
    if (result.isError || data.error) {
      const error = new Error(`Engine ${name} failed ${String(data.error || text).slice(0, 400)}`);
      error.code = data.error || /^([a-z_]+):/.exec(text)?.[1];
      throw error;
    }
    return data;
  }
}
