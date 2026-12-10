import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const DEFAULT_INFISICAL = 'D:/Tools/nodejs/infisical.cmd';
const DEFAULT_INFISICAL_PROJECT = '93c3d1b5-2895-47fa-8b20-11da6606b16f';
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function resolveMcpCredentials(options = {}) {
  const endpoint = options.endpoint || process.env.GEFEISITES_MCP_URL;
  let token = options.token || process.env.GEFEISITES_MCP_TOKEN;
  if (!token && process.platform === 'win32' && existsSync(DEFAULT_INFISICAL)) {
    try {
      const stdout = execFileSync(
        'cmd.exe',
        [
          '/d', '/s', '/c', DEFAULT_INFISICAL,
          'secrets', 'get', 'GEFEISITES_MCP_TOKEN',
          '--domain', 'http://localhost/api',
          '--projectId', DEFAULT_INFISICAL_PROJECT,
          '--env', 'dev',
          '--path', '/tools/gefeisites',
          '--output', 'json',
          '--silent',
        ],
        { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const parsed = JSON.parse(stdout);
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      token = entries.find((entry) => entry?.secretKey === 'GEFEISITES_MCP_TOKEN')?.secretValue || '';
    } catch {
      throw new Error('Cannot read GEFEISITES_MCP_TOKEN from local Infisical. Check local service and login.');
    }
  }
  if (!endpoint) throw new Error('Set GEFEISITES_MCP_URL or pass --endpoint <url>');
  if (!token) throw new Error('Set GEFEISITES_MCP_TOKEN or log in to local Infisical');
  return { endpoint, token };
}

export class McpClient {
  constructor(endpoint, token, fetcher = fetch, { retries = 3, retryDelayMs = 400 } = {}) {
    this.endpoint = new URL(endpoint);
    if (this.endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(this.endpoint.hostname)) throw new Error('Use HTTPS for the MCP endpoint');
    this.token = token;
    this.fetcher = fetcher;
    this.retries = retries;
    this.retryDelayMs = retryDelayMs;
    this.nextId = 1;
  }

  async request(method, params, notification = false) {
    const id = notification ? undefined : this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params });
    let response;
    let text;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await this.fetcher(this.endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
          headers: {
            'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${this.token}`, 'MCP-Protocol-Version': this.protocol || '2024-11-05',
            ...(this.session ? { 'Mcp-Session-Id': this.session } : {}),
          },
          body: payload,
        });
        if (!response.ok) {
          const error = new Error(`MCP ${method} returned HTTP ${response.status}`);
          error.retryable = TRANSIENT_STATUSES.has(response.status);
          throw error;
        }
        this.session = response.headers.get('mcp-session-id') || this.session;
        if (notification) return;
        text = await response.text();
        break;
      } catch (error) {
        const retryable = error?.retryable !== false;
        if (!retryable || attempt >= this.retries) throw error;
        await delay(this.retryDelayMs * (2 ** attempt));
      }
    }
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
