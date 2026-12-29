import ToolRecipes from '../ToolRecipes';
import { useRef, useState } from 'react';
import { Copy, Eye, EyeOff, KeyRound, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { MotionButton } from '../Motion';
import NumberStepper from '../NumberStepper';
import ResultPager from '../ResultPager';
import { useDocuments } from './document-context';
import { GeneratedCopy, GeneratedExport } from './GeneratedActions';
import { useTemporaryDisclosure } from './PrivateFields';
import './password.css';

export default function PasswordDocuments() {
  const { task, run, ready, busy, option, status, headingActions } = useDocuments();
  const { options: o } = task;
  const exclude = o.ambiguous !== 'keep';
  return (
    <div className="rp-scroll tool-document password-flow">
      <div className="rp-line password-head">
        {task.status !== 'idle' && status}
        <div className="rp-line rp-end">
          <ToolRecipes input={task.input} />
          {headingActions}
        </div>
      </div>
      <div className="password-layout">
        <section className="report-card password-options input-card" tabIndex={-1}>
          <header className="rp-line">
            <SlidersHorizontal size={17} />
            <h2>生成条件</h2>
          </header>
          <div className="password-fields">
            <div className="password-limits">
              <NumberStepper
                className="field-length"
                label="长度"
                value={o.length}
                min={4}
                max={256}
                disabled={busy}
                onChange={(length) => option({ length })}
              />
              <NumberStepper
                className="field-count"
                label="数量"
                value={o.count}
                min={1}
                max={100}
                disabled={busy}
                onChange={(count) => option({ count })}
              />
            </div>
            <label className="password-alphabet">
              字符集
              <select
                aria-label="字符集"
                value={o.charset}
                disabled={busy}
                onChange={(e) => option({ charset: e.target.value })}
              >
                <option value="all">字母、数字和符号</option>
                <option value="alnum">字母和数字</option>
                <option value="hex">十六进制</option>
                <option value="digits">纯数字</option>
              </select>
            </label>
            <div className="password-exclude">
              <label className="rp-line">
                <input
                  type="checkbox"
                  role="switch"
                  className="liquid-toggle"
                  checked={exclude}
                  disabled={busy}
                  onChange={(e) => option({ ambiguous: e.target.checked ? 'exclude' : 'keep' })}
                />
                排除易混淆字符
              </label>
              <small>
                字符 <code>I l 1 O 0 o</code>
              </small>
            </div>
            {task.error && (
              <div role="alert" className="task-error">
                {task.error}
              </div>
            )}
            {run}
          </div>
        </section>
        {ready && task.output ? (
          <PasswordList />
        ) : (
          <p className="password-note">
            <ShieldCheck size={16} />
            {task.status === 'stale'
              ? '条件已更改，请重新生成。'
              : '使用系统安全随机源，生成结果默认不落盘。'}
          </p>
        )}
      </div>
    </div>
  );
}

function PasswordList() {
  const { task, copy } = useDocuments();
  const items = task.output.split('\n');
  const [page, change] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [shown, show] = useTemporaryDisclosure(list);
  const start = page * 50;
  function changePage(next: number) {
    show(undefined);
    change(next);
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <section className="report-card password-results output-card" tabIndex={-1}>
      <header className="rp-line">
        <KeyRound size={18} />
        <h2>生成结果</h2>
        <span>
          {items.length} 条 · 每条 {items[0].length} 位
        </span>
        <div className="rp-line rp-end">
          <ResultPager
            label="密码分页"
            page={page}
            pages={Math.ceil(items.length / 50)}
            onPage={changePage}
          />
          <GeneratedCopy count={items.length} password />
        </div>
      </header>
      <div ref={list} className="password-list" role="region" tabIndex={0} aria-label="密码清单">
        {items.slice(start, start + 50).map((value, i) => {
          const n = start + i + 1;
          const visible = n === shown;
          const label = '第 ' + n + ' 条密码';
          return (
            <div className="password-item" key={n}>
              <span aria-hidden="true">{String(n).padStart(2, '0')}</span>
              <code aria-hidden={!visible}>{visible ? value : '•'.repeat(value.length)}</code>
              <button
                type="button"
                aria-label={(visible ? '隐藏' : '显示 10 秒') + label}
                className="text-button"
                onClick={() => show(visible ? undefined : n)}
              >
                {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                <span>{visible ? '隐藏' : '显示 10 秒'}</span>
              </button>
              <MotionButton
                className="secondary-button"
                variant="copy"
                onClick={() => void copy(value, '已复制第 ' + n + ' 条密码')}
                aria-label={'复制' + label}
              >
                <Copy size={14} />
                <span>复制</span>
              </MotionButton>
            </div>
          );
        })}
      </div>
      <footer className="rp-line">
        <span>每次只显示一条，10 秒后自动隐藏。</span>
        <div className="rp-end rp-line">
          <GeneratedExport />
        </div>
      </footer>
    </section>
  );
}
