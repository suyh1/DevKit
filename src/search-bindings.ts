import { tools } from './tools';
import { aliases, workspaceModules } from './catalog';
import { hexColor, parseColor } from './colors';
import { parseCsv } from './practical';
import { timestampDate } from './time-conversion';
import { ipv4 } from './extended';
import { sessionSeed } from './lan-protocols';
import { parseWorkspaceLink } from './workspace-link-format';
import { findCatalogCorrection } from './discovery';
import { parseHttpConfig } from './http-model';

export const searchBindings = {
  'devkit:tools': { tools },
  'devkit:catalog': { aliases, workspaceModules },
  'devkit:colors': { hexColor, parseColor },
  'devkit:practical': { parseCsv },
  'devkit:time-conversion': { timestampDate },
  'devkit:extended': { ipv4 },
  'devkit:lan-protocols': { sessionSeed },
  'devkit:workspace-link-format': { parseWorkspaceLink },
  'devkit:discovery': { findCatalogCorrection },
  'devkit:http-model': { parseHttpConfig },
};
