import { useState, type ReactNode } from 'react';
import { TextInput } from '../TextControl';
import { DocumentPair } from './DocumentFrame';
import { useUpgrade } from './use-upgrade';
import { TrialOutput, TrialSource, useTrialSource } from './TrialCode';
const sourceExample = '[{"id":"001","note":null},{"id":"002","note":""}]';
export const dialects = [
  ['sql', '标准 SQL'],
  ['mysql', 'MySQL'],
  ['postgresql', 'PostgreSQL'],
  ['sqlite', 'SQLite'],
  ['transactsql', 'SQL Server'],
  ['plsql', 'Oracle'],
];
const insertDialects = dialects.filter(([id]) => ['mysql', 'postgresql', 'sqlite'].includes(id));
export default function InsertPanel({ mode, dialect, hidden }: { mode: ReactNode; dialect: string; hidden: boolean }) {
  const { clear, busy, error, run, output } = useUpgrade('sql');
  const source = useTrialSource(clear);
  const [options, set] = useState({
    table: '',
    columns: '',
    nullMarker: '\\N',
    dialect: insertDialects.some(([id]) => id === dialect) ? dialect : 'postgresql',
    batch: '100',
  });
  const json = source.text.trimStart().startsWith('[');
  function setOption(key: string, value: string) {
    set({ ...options, [key]: value });
    clear();
  }
  const blocked = busy || source.loading;
  const label = insertDialects.find(([id]) => id === options.dialect)?.[1];
  function generate() {
    if (!blocked) run(source.text, options);
  }
  function sample() {
    if (!options.table) setOption('table', 'orders');
  }
  return (
    <section
      className="trial-workspace"
      aria-label="从 CSV 或 JSON 生成批量 INSERT"
      hidden={hidden}
      data-local-run
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          generate();
        }
      }}
    >
      <div className="rp-line">
        {mode}
        <label>
          方言
          <select
            aria-label="INSERT 方言"
            value={options.dialect}
            disabled={blocked}
            onChange={(e) => setOption('dialect', e.target.value)}
          >
            {insertDialects.map(([key, text]) => (
              <option value={key} key={key}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          目标表
          <TextInput
            value={options.table}
            placeholder="例如 public.orders"
            disabled={blocked}
            onChange={(e) => setOption('table', e.target.value)}
          />
        </label>
        <div className="rp-line rp-end">
          <label className="trial-count">
            每批行数
            <TextInput
              type="number"
              min={1}
              max={10000}
              value={options.batch}
              disabled={blocked}
              onChange={(e) => setOption('batch', e.target.value)}
            />
          </label>
          {busy ? (
            <button className="secondary-button" onClick={() => clear()}>
              取消生成
            </button>
          ) : (
            <button className="run-button" disabled={source.loading} onClick={generate}>
              生成 INSERT
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="task-error" role="alert">
          {error}
        </div>
      )}
      <DocumentPair minWidth={730}>
        <TrialSource
          title="CSV 或 JSON 数组"
          label="读取 CSV 或 JSON"
          source={source}
          language={json ? 'json' : 'text'}
          busy={busy}
          accept=".csv,.json,.txt"
          sample={sourceExample}
          onSample={sample}
        >
          <div className="rp-line trial-fields">
            <label>
              选取字段
              <TextInput
                disabled={blocked}
                aria-label="选取字段"
                placeholder="逗号分隔，留空使用全部"
                value={options.columns}
                onChange={(e) => setOption('columns', e.target.value)}
              />
            </label>
            {!json && (
              <label>
                CSV 空值标记
                <TextInput
                  disabled={blocked}
                  value={options.nullMarker}
                  onChange={(e) => setOption('nullMarker', e.target.value)}
                />
              </label>
            )}
            <span className="rp-scope">
              {json ? 'null 生成 NULL，空字符串保持为空字符串。' : '仅匹配标记的值转为 NULL。空字符串单独保留。'}
            </span>
          </div>
        </TrialSource>
        <TrialOutput
          title="INSERT 预览"
          output={output}
          language="sql"
          name={(options.table || 'table') + '-insert.sql'}
          subtitle={(options.table ? options.table + ' · ' : '') + label + ' · 每批 ' + options.batch + ' 行'}
        />
      </DocumentPair>
    </section>
  );
}
