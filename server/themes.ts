/** Sidebar themes the stylesheet defines (`[data-project-theme='...']` in src/css/tasklog.css). */
export const THEME_IDS = ['fresh-green', 'classic', 'charcoal', 'rose', 'navy', 'sky', 'forest', 'lavender', 'warm-orange'] as const;

export function isThemeId(value: unknown): value is (typeof THEME_IDS)[number] {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}
