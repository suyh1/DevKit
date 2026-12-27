import './select-menu';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './theme.css';
import { markAppearanceStartup } from './appearance-guard';

class AppBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="empty-state" role="alert">
      <strong>工作台显示中断</strong>
      <button className="secondary-button" onClick={() => this.setState({ failed: false })}>重新打开工作台</button>
    </main>;
  }
}

const DetachedLog=React.lazy(()=>import('./DetachedLog'));
if (!window.devkitLogView) markAppearanceStartup();
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AppBoundary>{window.devkitLogView
  ? <React.Suspense fallback={null}><DetachedLog /></React.Suspense>
  : <App />}</AppBoundary></React.StrictMode>);
