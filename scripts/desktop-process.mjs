import { spawn } from 'node:child_process';
import { once } from 'node:events';

export async function runDesktop(executable, args, options) {
  const restartExitCode = 75;
  const env = { ...options.env, DEVKIT_DESKTOP_RESTART_EXIT_CODE: String(restartExitCode) };
  let code;
  do {
    const child = spawn(executable, args, { ...options, env });
    [code] = await once(child, 'exit');
  } while (code === restartExitCode);
  return code ?? 1;
}
