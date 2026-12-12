import { Component, type ReactNode } from 'react';

// A failure in one dynamically loaded component must not tear down the
// workbench, including other hidden editors and their unsaved state.
export class PluginBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="empty-state" role="alert">
      <p>此插件暂时无法显示。其他栏目仍可使用。</p>
      <button type="button" className="secondary-button" onClick={() => this.setState({ failed: false })}>重试</button>
    </section>;
  }
}
