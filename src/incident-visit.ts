// Keep the return target only while its workspace is mounted. A copied URL contains no local navigation state.
export type IncidentVisit = {
  target: WeakRef<HTMLButtonElement>;
  source?: string;
  resource: string;
  name: string;
  id: string;
};
let visit: IncidentVisit | undefined;
export function rememberVisit(next?: IncidentVisit) {
  visit = next;
  return next;
}
export function incidentReturn(resource?: string) {
  return visit?.resource === resource && visit?.target.deref()?.isConnected ? visit : undefined;
}
