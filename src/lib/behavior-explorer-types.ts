export type ExplorerCondition = {
  field: string;
  op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists' | 'missing';
  value?: string;
  // Compare with a field on the same record instead of a literal value.
  otherField?: string;
};

export type ExplorerStep = {
  event: string;
  conditions: ExplorerCondition[]; // AND
  // Index is zero based. Match this field to a previous step's field.
  match?: { step: number; field: string; previousField: string };
  allowSame?: boolean;
  firstBy?: string; // First observed occurrence per event and key in this Visit, before conditions.
};

export type ExplorerConfig = {
  mode: 'objects' | 'funnel';
  steps: ExplorerStep[]; // 1 in objects mode, 2..8 in funnel
  groupBy: string[]; // up to 3 fields from the selected object or first step
  objectKeys: string[]; // 0..3 fields within a Visit. Empty = Visit.
  lookup?: { event: string; key: string; sequence: string };
  sequence?: string; // highest integer wins within the object
  numerator?: string; // optional pair for progress
  denominator?: string;
  duration?: string; // optional numeric value, no automatic unit conversion
  durationUnit?: string; // display label
};

export type ExplorerGroup = {
  dimensions: (string | null)[];
  count: number; // selected objects or entering visits
  visits: number;
  repeatVisits: number; // visits with >= 2 different selected objects in this group
  steps: number[]; // funnel counts including first step
  // Exclusive buckets [0,25), [25,50), [50,75), [75,100), 100%, unknown
  distribution: number[];
  durationCount: number;
  durationMean: number | null;
};
export type ExplorerResult = {
  total: ExplorerGroup;
  groups: ExplorerGroup[]; // top 100 by count if grouping enabled
  groupCount: number;
  details: {
    index: number; // arbitrary ordinal, not an actual ID
    dimensions: (string | null)[];
    numerator: number | null;
    denominator: number | null;
    duration: number | null;
    snapshots: number;
  }[]; // up to 100 matching objects
  quality: {
    rows: number; // input records after scope filters, before conditions
    unmarked: number; // unknown synthetic flag
    unknownAccess: number;
    missingKeys: number; // records lacking usable grouping key/sequence
    conflicts: number; // objects excluded for conflicting final snapshots
    limited: boolean; // true if groups/details truncated for display only
  };
};

export type ExplorerRow = {
  visit: string;
  time: number;
  event: string;
  props: Record<string, string | number | boolean>;
  accessType: 'manual' | 'automated' | 'unknown';
  synthetic: boolean | null;
};
