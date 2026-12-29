import { useState } from 'react';

import { useConfirmation } from './Confirmation';

export function useFileAssignment() {
  const confirm = useConfirmation();
  return async (incoming: FileList | File[], labels: string[], undoable = false) => {
    const files = Array.from(incoming);
    if (files.length < 2) return files;
    const order = labels.map((_, i) => i);
    const pair = labels.length === 2;
    const accepted = await confirm({
      title: pair ? '分配两份输入' : '选择要导入的文件',
      detail: <ToolFileAssignment files={files} labels={labels} order={order} undoable={undoable} />,
      confirm: pair ? '按此顺序导入' : '导入所选文件', cancel: '取消', primary: true,
    });
    return accepted ? order.map(index => files[index]) : [];
  };
}

export function useSingleFile(pick: (file: File) => void) {
  const assign = useFileAssignment();
  return async (files: FileList | File[]) => {
    const [file] = await assign(files, ['输入']);
    if (file) pick(file);
  };
}

function ToolFileAssignment({ files, labels, order, undoable }: {
  files: File[]; labels: string[]; order: number[]; undoable: boolean;
}) {
  const [selected, setSelected] = useState([...order]);
  function assign(next: number[]) {
    order.splice(0, order.length, ...next);
    setSelected(next);
  }
  return <div className="tool-file-assignment">
    <p>收到 {files.length} 个文件。{labels.length === 2 ? '请核对左右两侧的内容。' : '此处只接受一份输入，请选择文件。'}
      {undoable && '读取成功后才会替换，导入后可撤销。'}</p>
    {labels.map((label, side) => <label key={side}>
      <strong>{label}</strong>
      <select aria-label={label + '文件'} value={selected[side]} onChange={e => {
        const next = [...selected], index = Number(e.target.value);
        if (next[1 - side] === index) next[1 - side] = next[side];
        next[side] = index;
        assign(next);
      }}>
        {files.map((file, i) => <option key={i} value={i}>{i + 1}. {file.name}</option>)}
      </select>
      <span>{files[selected[side]].name} · {files[selected[side]].size.toLocaleString()} 字节</span>
    </label>)}
    {labels.length === 2 && <button type="button" className="secondary-button" onClick={() => assign([...selected].reverse())}>交换左右文件</button>}
    {files.length > labels.length && <small>其余 {files.length - labels.length} 份不会导入。</small>}
  </div>;
}
