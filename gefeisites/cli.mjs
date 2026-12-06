import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadProject, auditProject, renderPage, projectRoot } from './lib/project.mjs';
import { McpClient } from './lib/mcp.mjs';
import { importProject } from './lib/import.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '4336' }, site: { type: 'string' }, write: { type: 'boolean', default: false }, original: { type: 'boolean', default: false } } });
async function main() {
  const project = await loadProject();
  const command = positionals[0];
  if (command === 'check') { console.log(JSON.stringify(await auditProject(project), null, 2)); return; }
  if (command === 'import') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    if (!process.env.GEFEISITES_MCP_URL || !process.env.GEFEISITES_MCP_TOKEN) throw new Error('Set GEFEISITES_MCP_URL and GEFEISITES_MCP_TOKEN in the process environment');
    const client = new McpClient(process.env.GEFEISITES_MCP_URL, process.env.GEFEISITES_MCP_TOKEN);
    await client.initialize();
    await client.call('get_guide', { part: 'toc' });
    console.log(JSON.stringify(await importProject(project, client, values.site, { write: values.write }), null, 2)); return;
  }
  if (command !== 'preview') throw new Error('Use check, preview [--original] [--port 4336], or import --site <id> [--write]');
  const dist = path.join(projectRoot, 'dist');
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.pf_fragment': 'application/octet-stream', '.pf_index': 'application/octet-stream', '.pf_meta': 'application/octet-stream' };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const page = project.pages.find((entry) => entry.path === pathname);
      if (page && !values.original) { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(renderPage(project, page)); return; }
      let file = path.resolve(dist, `.${pathname}`);
      if (!file.startsWith(dist + path.sep) && file !== dist) { response.writeHead(403); response.end(); return; }
      try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html'); } catch { /* Serve the source 404 below. */ }
      try {
        const content = await readFile(file);
        response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
        response.end(content);
      } catch {
        response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(values.original ? await readFile(path.join(dist, '404.html')) : renderPage(project, project.notFound));
      }
    } catch { response.writeHead(500); response.end('Preview failed'); }
  });
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  server.listen(Number(values.port), '127.0.0.1', () => console.log(`${values.original ? 'Original' : 'Engine'} preview http://127.0.0.1:${values.port}`));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
