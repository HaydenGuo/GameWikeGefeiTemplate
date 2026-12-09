import { createServer } from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadProject, auditProject, renderPage, projectRoot } from './lib/project.mjs';
import { McpClient } from './lib/mcp.mjs';
import { importProject } from './lib/import.mjs';
import { assetRoutes } from './lib/routes.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '4336' }, site: { type: 'string' }, zone: { type: 'string' }, status: { type: 'string' }, write: { type: 'boolean', default: false }, original: { type: 'boolean', default: false } } });
async function main() {
  const project = await loadProject();
  const command = positionals[0];
  if (command === 'routes') {
    const assetPaths = JSON.parse(await readFile(path.join(project.source, 'asset-paths.json'), 'utf8'));
    const config = JSON.parse(await readFile(path.join(projectRoot, 'gefeisites/wrangler.jsonc'), 'utf8'));
    const routes = assetRoutes(assetPaths, values.site, values.zone);
    await mkdir(path.join(projectRoot, '.gefei'), { recursive: true });
    const output = path.join(projectRoot, '.gefei/wrangler-assets.json');
    await writeFile(output, JSON.stringify({ ...config, main: '../gefeisites/worker.mjs', assets: { ...config.assets, directory: '../dist' }, routes }, null, 2) + '\n');
    console.log(JSON.stringify({ output, routes }, null, 2));
    return;
  }
  if (command === 'check') { console.log(JSON.stringify(await auditProject(project), null, 2)); return; }
  if (command === 'import') {
    if (!values.site) throw new Error('Use --site <site-id-or-domain>');
    if (!process.env.GEFEISITES_MCP_URL || !process.env.GEFEISITES_MCP_TOKEN) throw new Error('Set GEFEISITES_MCP_URL and GEFEISITES_MCP_TOKEN in the process environment');
    const client = new McpClient(process.env.GEFEISITES_MCP_URL, process.env.GEFEISITES_MCP_TOKEN);
    await client.initialize();
    await client.call('get_guide', { part: 'toc' });
    console.log(JSON.stringify(await importProject(project, client, values.site, { write: values.write, status: values.status }), null, 2)); return;
  }
  if (command !== 'preview') throw new Error('Use check, routes --site <hostname>, preview [--original] [--port 4336], or import --site <id> [--write]');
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
