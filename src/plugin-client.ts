export async function loadClient(id:string, revision:string, attempt=0) {
  const url = new URL('/official-plugins/assets/' + encodeURIComponent(id) + '/client.js', document.baseURI);
  url.searchParams.set('v', revision);
  // A rejected module import is cached by URL, even after connectivity returns.
  if (attempt) url.searchParams.set('retry', String(attempt));
  return import(/* @vite-ignore */ url.href);
}
