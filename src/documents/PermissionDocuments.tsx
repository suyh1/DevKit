import { useState } from 'react';
import { ArrowRightLeft, Copy } from 'lucide-react';
import { permissionDetails, permissionValue } from '../permissions-value';
import { TextInput } from '../TextControl';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import './permissions.css';

const roles = ['所有者', '所属组', '其他人'];
const rights = [
  ['读取', 'r'],
  ['写入', 'w'],
  ['执行', 'x'],
];
const flags = ['setuid', 'setgid', 'sticky'] as const;
const meaning = [
  '执行文件时可采用文件所有者的有效用户 ID。',
  '执行文件时可采用所属组的有效组 ID，目录中新建项目可继承该组。',
  '在目录中限制删除与重命名他人文件。',
];
type Input = 'octal' | 'symbolic';

export default function PermissionDocuments() {
  const { task, busy, onEdit, ready, copy } = useDocuments();
  const [draft, change] = useState<{ field: Input; text: string }>();
  const raw = task.input;
  const field = draft?.text === raw ? draft.field : /^\s*\d*\s*$/.test(raw) ? 'octal' : 'symbolic';
  const value = permissionValue(raw);
  const data = permissionDetails(value ?? 0);
  const present = value !== null;
  const invalid = !!raw.trim() && !present;
  const special = flags.filter((key) => data.special[key]);
  const expanded = special.length > 0;
  const octal = expanded ? data.octal : data.octal.slice(1);
  function update(field: Input, text: string) {
    change({ field, text });
    onEdit({ input: text });
  }
  function flip(bit: number) {
    const next = (value ?? 0) ^ bit;
    update('octal', next.toString(8).padStart(3, '0'));
  }
  const settings = (
    <div className="rp-line perm-inputs input-card" tabIndex={-1}>
      <label>
        八进制
        <TextInput
          aria-label="八进制权限"
          inputMode="numeric"
          placeholder="644"
          disabled={busy}
          aria-invalid={invalid && field === 'octal'}
          value={field === 'octal' ? raw : present ? octal : ''}
          onChange={(e) => update('octal', e.target.value)}
        />
      </label>
      {expanded && (
        <span role="status" className="perm-flag">
          <b>首位 {data.octal[0]}</b>
          {special.join('、')} 开启
        </span>
      )}
      <ArrowRightLeft size={16} />
      <label>
        符号
        <TextInput
          aria-label="符号权限"
          placeholder="rw-r--r--"
          disabled={busy}
          spellCheck={false}
          aria-invalid={invalid && field === 'symbolic'}
          value={field === 'symbolic' ? raw : present ? data.symbolic : ''}
          onChange={(e) => update('symbolic', e.target.value)}
        />
      </label>
    </div>
  );
  return (
    <DocumentFrame
      inputLabel="修改权限"
      outputLabel={ready ? '查看解释' : '解释权限'}
      settings={settings}
      hidePrevious
      help={<p>{data.note}</p>}
    >
      {invalid && !task.error && (
        <p role="alert" className="perm-invalid">
          请输入 3–4 位八进制权限，或 9 位符号权限。可带文件类型前缀。
        </p>
      )}
      <div className="perm-view output-card" data-special={expanded} tabIndex={-1}>
        <section className="report-card perm-matrix">
          <header className="rp-line">
            <h2>权限矩阵</h2>
            {present && (
              <div className="rp-line rp-end perm-result">
                <strong>
                  <b>{expanded ? octal[0] : ''}</b>
                  {octal.slice(-3)}
                </strong>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="复制八进制权限"
                  onClick={() => void copy(octal)}
                >
                  <Copy size={14} />
                </button>
                <code>{data.symbolic}</code>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="复制符号权限"
                  onClick={() => void copy(data.symbolic)}
                >
                  <Copy size={14} />
                </button>
              </div>
            )}
          </header>
          <fieldset disabled={busy || invalid} aria-label="常规权限">
            {data.groups.map(({ role, symbolic }, i) => (
              <div key={role} className="perm-row">
                <strong>{roles[i]}</strong>
                {rights.map(([right, letter], j) => {
                  const bit = 1 << (8 - i * 3 - j);
                  return (
                    <label key={letter}>
                      <input
                        type="checkbox"
                        aria-label={roles[i] + right}
                        checked={!!((value ?? 0) & bit)}
                        onChange={() => flip(bit)}
                      />
                      <span>{right}</span>
                      <code>{letter}</code>
                    </label>
                  );
                })}
                {expanded && (
                  <span className="perm-special-status">
                    {flags[i]} · {data.special[flags[i]] ? '开启' : '关闭'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!present}
                  className="text-button"
                  aria-label={'复制' + roles[i] + '符号'}
                  onClick={() => void copy(symbolic)}
                >
                  <code>{present ? symbolic : '—'}</code>
                  <Copy size={13} />
                </button>
              </div>
            ))}
          </fieldset>
          <fieldset className="perm-special" disabled={busy || invalid} aria-label="特殊位">
            <strong>特殊位</strong>
            {flags.map((flag, i) => (
              <label key={flag}>
                <input
                  type="checkbox"
                  aria-label={flag}
                  checked={data.special[flag]}
                  onChange={() => flip(1 << (11 - i))}
                />
                {flag}
                <small>{data.special[flag] ? '开启' : '关闭'}</small>
              </label>
            ))}
          </fieldset>
          {present && (ready || expanded) && (
            <div className="perm-descriptions">
              {data.groups.map((group, i) => {
                const words = [group.read && '读', group.write && '写', group.execute && '执行']
                  .filter(Boolean)
                  .join('、');
                return (
                  <div key={group.role}>
                    <strong>
                      {roles[i]} · {words || '无常规权限'}
                    </strong>
                    {data.special[flags[i]] && (
                      <p>
                        {flags[i]} 已开启。{meaning[i]}
                        {group.execute ? '执行位开启，使用小写' : '执行位关闭，使用大写'}{' '}
                        <code>{group.symbolic[2]}</code>。
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        {present && (
          <footer className="rp-line perm-command">
            <strong>命令参考</strong>
            <code>{data.command}</code>
            <span>仅展示，不执行</span>
            <button type="button" className="text-button" onClick={() => void copy(data.command)}>
              复制命令
            </button>
          </footer>
        )}
      </div>
    </DocumentFrame>
  );
}
