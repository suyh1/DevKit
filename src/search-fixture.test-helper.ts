import { installTools } from './catalog-fixture.test-helper';
import { searchBindings } from './search-bindings';
import { setSearchProvider } from './task-discovery';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const url = pathToFileURL(path.resolve('scripts/search-fixture.mjs')).href;
const { searchFixture } = await import(/* @vite-ignore */ url);
const provider = await searchFixture(searchBindings,installTools);
setSearchProvider(provider);
export const hasSearch = !!provider;
