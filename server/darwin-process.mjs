import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// The system Ruby Fiddle bridge calls Darwin's libproc and sysctl without an
// Xcode installation or an ABI-specific Node addon. Only argv is returned.
const probe = String.raw`
require 'fiddle/import'
require 'json'
module KernelInfo
  extend Fiddle::Importer
  dlload '/usr/lib/libSystem.B.dylib', '/usr/lib/libproc.dylib'
  extern 'int sysctl(void*, unsigned int, void*, void*, void*, size_t)'
  extern 'int proc_pidinfo(int, int, unsigned long long, void*, int)'
  extern 'int proc_pidpath(int, void*, unsigned int)'
end
def birth(pid, expected_group = nil)
  # proc_bsdinfo on Apple Silicon: pid at 12, start timeval at 120.
  info = "\0".b * 136
  n = KernelInfo.proc_pidinfo(pid, 3, 0, info, info.bytesize)
  return nil unless n == info.bytesize
  return nil unless info.byteslice(12, 4).unpack1('L') == pid
  return :moved if expected_group && info.byteslice(100, 4).unpack1('L') != expected_group
  return :zombie if info.byteslice(4, 4).unpack1('L') == 5 # SZOMB
  sec, usec = info.byteslice(120, 16).unpack('Q2')
  raise 'invalid process start' unless sec > 0 && usec < 1_000_000
  [sec.to_s, (sec * 1_000_000 + usec).to_s]
end
def system_value(mib, capacity)
  out = "\0".b * capacity
  size = [capacity].pack('J')
  rc = KernelInfo.sysctl(mib.pack('i*'), mib.length, out, size, nil, 0)
  raise 'kernel query failed' unless rc == 0
  out.byteslice(0, size.unpack1('J'))
end
if ARGV.shift == 'group'
  group = Integer(ARGV.shift)
  puts JSON.generate(ARGV.map { |id| [id.to_i, birth(id.to_i, group)] })
  exit
end
pid = Integer(ARGV.fetch(0))
started = birth(pid)
raise 'no live identity' unless started.is_a?(Array)
path = "\0".b * 4096
raise 'unavailable executable' unless KernelInfo.proc_pidpath(pid, path, path.bytesize) > 0
limit = system_value([1, 8], 4).unpack1('i')
raise 'invalid argument limit' unless limit.between?(4, 16 * 1024 * 1024)
data = system_value([1, 49, pid], limit)
argc = data.unpack1('i')
raise 'invalid argument count' unless argc && argc.between?(1, data.bytesize - 4)
offset = data.index("\0", 4) + 1
offset += 1 while data.getbyte(offset) == 0
args = Array.new(argc) do
  stop = data.index("\0", offset)
  raise 'incomplete arguments' unless stop
  argument = data.byteslice(offset, stop-offset).force_encoding('UTF-8')
  offset = stop + 1
  argument
end
raise 'process changed during read' unless birth(pid) == started
puts JSON.generate([path.split("\0", 2).first.force_encoding('UTF-8'), args, *started])
`;

async function query(mode, pids) {
  const { stdout } = await execute('/usr/bin/ruby', ['--disable-gems', '-e', probe, '--', mode, ...pids.map(String)],
    { timeout: 4000, maxBuffer: 4 * 1024 * 1024, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
  return JSON.parse(stdout);
}

export async function darwinIdentity(pid) {
  const [file, args, created, birthId] = await query('process', [pid]);
  return { executable: await realpath(file), args, created, birthId };
}

export async function darwinGroupBirths(group, pids) {
  return new Map(await query('group', [group, ...pids]));
}
