import config from '../config/wiki-design.json';

export const profiles = ['classic', 'field', 'tactical'] as const;
export type WikiDesign = typeof profiles[number];
export function parseDesign(value: unknown): WikiDesign {
  if (typeof value !== 'string' || !profiles.includes(value as WikiDesign)) {
    throw new Error('designProfile must be classic, field or tactical');
  }
  return value as WikiDesign;
}
export const design = parseDesign(config.profile);