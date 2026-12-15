import { allowedArticleSlugs } from '../../src/generated/allowed-article-slugs.js';
import { articleView } from '../../src/lib/popular-handlers.js';
import { createNeonPopularDatabase } from '../../src/lib/neon-popular-db.js';

export interface PagesEnv {
  DATABASE_URL?: string;
}

export async function POST(request: Request, env?: PagesEnv): Promise<Response> {
  const conn = env?.DATABASE_URL ?? (typeof process !== 'undefined' ? process.env.DATABASE_URL : undefined);
  return articleView(request, allowedArticleSlugs, createNeonPopularDatabase(conn));
}

export async function onRequestPost(context: { request: Request; env?: PagesEnv }): Promise<Response> {
  return POST(context.request, context.env);
}
