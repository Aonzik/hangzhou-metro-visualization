import type {
  Dataset,
  Geo,
  Group,
  Manifest,
  Metadata,
  Slice,
  Station,
  Edge,
  Day,
  Analysis,
} from './types';
export async function json<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}${path}`, { signal });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}
export async function loadData(): Promise<Dataset> {
  const [
    stations,
    edges,
    calendar,
    metadata,
    quality,
    analytics,
    weekday,
    weekend,
    holiday,
    geo,
    manifest,
  ] = await Promise.all([
    json<{ nodes: Station[] }>('data/stations.json'),
    json<{ edges: Edge[] }>('data/edges.json'),
    json<{ days: Day[] }>('data/calendar.json'),
    json<Metadata>('data/metadata.json'),
    json<Record<string, unknown>>('data/quality_report.json'),
    json<{ groups: Record<Group, Analysis> }>('data/analytics.json'),
    json<Slice>('data/weekday.json'),
    json<Slice>('data/weekend.json'),
    json<Slice>('data/holiday.json'),
    json<Geo>('geo/hangzhou_vector.json'),
    json<Manifest>('tiles/manifest.json'),
  ]);
  return {
    stations: stations.nodes,
    edges: edges.edges,
    calendar: calendar.days,
    metadata,
    quality,
    analytics: analytics.groups,
    groups: { weekday, weekend, holiday },
    geo,
    manifest,
  };
}
