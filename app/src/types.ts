export type Value = number | null;
export interface Slice {
  in: Value[][];
  out: Value[][];
  status: string[][];
  samples?: number[][];
  days?: number;
  dates?: string[];
}
export interface Station {
  node_index: number;
  station_id: number;
  name_2019: string;
  longitude_gcj02: number;
  latitude_gcj02: number;
  lines_2019: string[];
  mapping_status: string;
}
export interface Edge {
  source: number;
  target: number;
  line_2019: string;
}
export interface Stat {
  node: number;
  am: Value;
  pm: Value;
  delta: Value;
  total: number;
  complete: boolean;
}
export interface Analysis {
  stations: Stat[];
  similarity: Value[][];
}
export type Group = 'weekday' | 'weekend' | 'holiday';
export type SpatialMode = 'am' | 'pm' | 'time';
export interface Day {
  date: string;
  day_type: Group;
  total_flow: number;
  missing_rows: number;
}
export interface Metadata {
  source_tier: string;
  limitations?: string[];
  app: { times: string[] };
  [key: string]: unknown;
}
export interface Geometry {
  type: string;
  coordinates: number[] | number[][] | number[][][] | number[][][][];
}
export interface Geo {
  features: GeoFeature[];
}
export type GeoKind = 'water' | 'district' | 'subdistrict' | 'road';
export interface GeoFeature {
  geometry: Geometry;
  properties: { name: string; kind: GeoKind; anchors?: number[][] };
}
export interface Manifest {
  tiles: string[];
  expected: number;
  verified: number;
  attribution: string;
}
export interface Dataset {
  stations: Station[];
  edges: Edge[];
  calendar: Day[];
  metadata: Metadata;
  quality: Record<string, unknown>;
  analytics: Record<Group, Analysis>;
  groups: Record<Group, Slice>;
  geo: Geo;
  manifest: Manifest;
}
export interface Frame {
  time: number;
  continuous: boolean;
}
export interface Clock {
  current: Frame;
  subscribe: (fn: (f: Frame) => void) => () => void;
  set: (f: Frame) => void;
}
