// Pure data contract: usable by site-brief and editors without loading Astro.
export const widgetRegistry = {
  layouts: {
    home: ['stacked'],
    category: ['rows', 'db-catalog'],
    article: ['right-rail', 'wiki-rail', 'hero-banner', 'db-dossier'],
  },
  components: {
    SiteHeader: ['glass-bar', 'compact-db', 'ink-brand', 'sidebar-rail', 'pill-dock'],
    SiteFooter: ['compact-bar', 'editorial-band', 'atlas-index'],
    QuickStart: ['panel'],
    ArticleCover: ['framed'],
    TableOfContents: ['panel'],
  },
} as const;

type Registry = typeof widgetRegistry;
type Choices<T extends Record<string, readonly string[]>> = {
  [K in keyof T]?: 'default' | T[K][number];
};
export type WidgetDesign = { [G in keyof Registry]?: Choices<Registry[G]> };

function object(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`Widget design: ${path} must be an object`);
  }
}

export function parseWidgetDesign(raw: unknown): WidgetDesign {
  object(raw, 'widgetDesign');
  for (const [group, entries] of Object.entries(raw)) {
    if (!Object.hasOwn(widgetRegistry, group)) throw new Error(`Widget design: unknown group ${group}`);
    object(entries, group);
    const slots: Record<string, readonly string[]> = widgetRegistry[group as keyof Registry];
    for (const [slot, value] of Object.entries(entries)) {
      if (!Object.hasOwn(slots, slot) || typeof value !== 'string' ||
          (value !== 'default' && !slots[slot].includes(value))) {
        throw new Error(`Widget design: invalid ${group}.${slot}`);
      }
    }
  }
  return raw as WidgetDesign;
}

export function pageLayout(config: WidgetDesign, page: keyof Registry['layouts']) {
  const layout = config.layouts?.[page];
  return layout === 'default' ? undefined : layout;
}

// Implementations are imported by the owning page, never from a JSON path.
export function resolveWidget<K extends keyof Registry['components'], T>(
  config: WidgetDesign, slot: K, original: T,
  variants: Record<Registry['components'][K][number], T>,
): T {
  const choice = config.components?.[slot];
  if (!choice || choice === 'default') return original;
  return variants[choice as Registry['components'][K][number]] ?? original;
}
