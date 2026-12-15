import { allowedArticleSlugs } from '../../src/generated/allowed-article-slugs.js';
import { popularArticles } from '../../src/lib/popular-handlers.js';
import { createNeonPopularDatabase } from '../../src/lib/neon-popular-db.js';

export interface PagesEnv {
  DATABASE_URL?: string;
}

export async function GET(request: Request, env?: PagesEnv): Promise<Response> {
  const conn = env?.DATABASE_URL ?? (typeof process !== 'undefined' ? process.env.DATABASE_URL : undefined);
  return popularArticles(request, allowedArticleSlugs, createNeonPopularDatabase(conn));
}

export async function onRequestGet(context: { request: Request; env?: PagesEnv }): Promise<Response> {
  return GET(context.request, context.env);
}
