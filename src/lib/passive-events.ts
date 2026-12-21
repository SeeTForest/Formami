// Technical snapshots are queryable events, never evidence of an interaction.
export const PASSIVE_EVENT_NAMES = [
  'page_summary',
  'game_round_summary',
  'game_config_summary',
  'blog_diagnostic',
] as const;
const namesSQL = PASSIVE_EVENT_NAMES.map(name => `'${name}'`).join(', ');

// Column arguments are developer-owned SQL identifiers, never request input.
export function activeEventSQL(column = 'event_name') {
  return `coalesce(${column}, '') not in (${namesSQL})`;
}

export function activeHourlyEventSQL(column = 'event_name') {
  return `arrayExists(name -> name not in (${namesSQL}), ${column})`;
}
