import { lanRequest } from './lan-api';

export async function readSessionClipboard(): Promise<string> {
  return window.devkitDesktop?.lanHosts ? lanRequest<string>('clipboard-read') : navigator.clipboard.readText();
}
