export function buildRoutingBatch(platform, operations, action, command, configs) {
  return operations.map((op, index) => {
    const state = command(platform, op, action === 'add' ? 'state' : 'owned');
    if (op.kind === 'handshake') {
      return platform === 'win32'
        ? "if ((& {\n" + state + "\n}) -ne 'present') { throw '未检测到隧道握手' }"
        : "[ \"$(\n" + state + "\n)\" = present ] || { echo '未检测到隧道握手' >&2; exit 1; }";
    }
    const apply = command(platform, op, action, configs?.[op.role]);
    const after = action === 'add' ? 'present' : 'missing';
    if (platform === 'win32') {
      const condition = action === 'add'
        ? "if ($before -eq 'present' -or $before -eq 'local') { return }; if ($before -ne 'missing') { throw '配置前状态无法确认' }"
        : "if ($before -eq 'missing' -or $before -eq 'local') { return }; if ($before -notin @('present','partial')) { throw '配置前状态无法确认' }";
      return "& {\n$before = & {\n" + state + "\n}\n" + condition + "\n& {\n" + apply +
        "\n} | Out-Null\nif ((& {\n" + state + "\n}) -ne '" + after + "') { throw '系统网络状态未达到预期' }\n" +
        (action === 'add' ? "'DEVKIT_ADDED " + index + "'\n" : '') + "}";
    }
    const condition = action === 'add' ? 'present|local) exit 0;; missing) ;;'
      : 'missing|local) exit 0;; present|partial) ;;';
    return "(\nbefore=$(\n" + state + "\n)\ncase \"$before\" in " + condition +
      " *) echo '配置前状态无法确认' >&2; exit 1;; esac\n(\n" + apply + "\n)\n[ \"$(\n" + state +
      "\n)\" = '" + after + "' ] || { echo '系统网络状态未达到预期' >&2; exit 1; }\n" +
      (action === 'add' ? "echo 'DEVKIT_ADDED " + index + "'\n" : '') + ")";
  }).join('\n');
}
