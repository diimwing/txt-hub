import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { KeywordsConfig, SourcesConfig, WatchSource } from '@txt-hub/shared';

/** Repo root, resolved from this file's location (packages/fetcher/src). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CONFIG_DIR = path.join(REPO_ROOT, 'config');

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(CONFIG_DIR, file), 'utf8')) as T;
}

export interface AppConfig {
  sources: SourcesConfig;
  keywords: KeywordsConfig;
  watch: WatchSource[];
}

export async function loadConfig(): Promise<AppConfig> {
  const [sources, keywords, watch] = await Promise.all([
    readJson<SourcesConfig>('sources.json'),
    readJson<KeywordsConfig>('keywords.json'),
    readJson<WatchSource[]>('watch.json'),
  ]);
  return { sources, keywords, watch };
}
