import { searchProvider } from './task-discovery';

export const requestedText = (query: string) => searchProvider?.requestedText(query) ?? query;
export const isTaskQuery = (query: string) => searchProvider?.isTaskQuery(query) ?? false;
