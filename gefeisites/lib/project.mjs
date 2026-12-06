import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { splitDocument } from '../export.mjs';

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export const defaultSource = path.join(projectRoot, 'gefeisites/export');
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export async function loadProject(source = defaultSource) {
  const json = async (name) => JSON.parse(await readFile(path.join(source, name), 'utf8'));
  const site = await json('site.json');
  const pages = await json('pages.json');
  const notFound = await json('404.json');
  const theme = {};
  for (const name of ['layout.html', 'page.html', '404.html']) theme[name] = await readFile(path.join(source, 'theme', name), 'utf8');
  const icon = path.join(projectRoot, 'public/brand-mark-512.png');
  const bytes = await readFile(icon);
  return { site, pages, notFound, theme, source, assets: [{ path: '/brand-mark-512.png', file: 'public/brand-mark-512.png', absoluteFile: icon, brand: true, bytes: bytes.length, sha256: sha256(bytes), note: 'Original template brand mark' }] };
}

export function renderPage(project, page) {
  const escape = (text = '') => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(page.title)}</title><meta name="description" content="${escape(page.description)}">`;
  const content = page.content;
  return `<!DOCTYPE html>\n<html${content.html_attributes}>\n<head>${head}${content.source_head}</head>\n<body${content.body_attributes}>${content.html}</body>${content.document_tail}`;
}

export async function auditProject(project) {
  for (const page of [...project.pages, project.notFound]) {
    const original = splitDocument(await readFile(path.join(projectRoot, 'dist', page.source.file), 'utf8'));
    if (original.body !== page.content.html) throw new Error(`Body differs from source ${page.path}`);
    if (original.presentationHead !== page.content.source_head) throw new Error(`Presentation head differs from source ${page.path}`);
    if (original.documentTail !== page.content.document_tail) throw new Error(`Document tail differs from source ${page.path}`);
    if (sha256(original.body) !== page.source.body_sha256) throw new Error(`Source hash mismatch ${page.path}`);
    const rendered = splitDocument(renderPage(project, page));
    if (rendered.body !== original.body) throw new Error(`Rendered body differs from source ${page.path}`);
    if (rendered.documentTail !== original.documentTail) throw new Error(`Rendered tail differs from source ${page.path}`);
  }
  return { pages: project.pages.length, sourceDocuments: project.pages.length + 1, bodyAndPresentationHead: 'identical' };
}
