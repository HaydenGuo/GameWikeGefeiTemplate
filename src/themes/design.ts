import config from '../config/widget-design.json';
import { parseWidgetDesign } from '../lib/widget-registry';

// Kept separate from wiki-design.ts: the legacy initializer imports that module.
export const widgets = parseWidgetDesign(config);
