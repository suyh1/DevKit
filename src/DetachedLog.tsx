import { useEffect, useState } from 'react';
import type { LogSource } from './logs-api';
import LogPane from './LogPane';
import { TextInput } from './TextControl';
import './logs.css';

export default function DetachedLog() {
  const [source, setSource] = useState<LogSource>();
  const [query, setQuery] = useState(''),
    [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void window
      .devkitLogView!.source()
      .then((item) => {
        if (live) setSource(item);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <main className="log-center log-detached">
      <div className="log-toolbar">
        <TextInput
          placeholder="筛选本窗日志"
          value={query}
          aria-label="筛选日志内容"
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span>已脱敏</span>
        <button className="secondary-button" onClick={() => setPaused(!paused)}>
          {paused ? '继续追踪' : '暂停接收'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {source && (
        <LogPane
          detached
          active
          visible
          focused
          tracking={!paused}
          source={source}
          query={query}
          regex={false}
          level="all"
          redact
          refreshSeconds={2}
          waiting={false}
          close={() => window.close()}
        />
      )}
    </main>
  );
}
