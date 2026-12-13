export type ConfigGuideEntry = {folder: string; title: string; restoreNotice?: string; files: Record<string,string>};
export const configDirectory: { path: string; title: string; files: Record<string, string>; provider?: string }[];
export function configGuide(plugins?: readonly {id:string; installedGuide?: ConfigGuideEntry[]}[]): typeof configDirectory;
