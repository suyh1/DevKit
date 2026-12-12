import { pluginAssetUrl } from '../official-plugins';

type Mermaid = {
  initialize: (o: Record<string, unknown>) => void;
  render: (id: string, source: string) => Promise<{ svg: string }>;
};
let engine: Promise<Mermaid> | undefined;
const scope = () => window as Window & { mermaid?: Mermaid };
export function releaseDiagramEngine() {
  engine = undefined;
  delete scope().mermaid;
}

function renderer(provider: string) {
  if (engine) return engine;
  const loading = new Promise<Mermaid>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = pluginAssetUrl(provider, 'mermaid.min.js');
    script.onload = () => {
      try {
        const api = scope().mermaid;
        delete scope().mermaid;
        if (engine !== loading || !api) throw Error('绘图插件已停止。');
        api.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          flowchart: { htmlLabels: false },
          maxTextSize: 100000,
        });
        resolve(api);
      } catch (error) {
        reject(error);
      } finally {
        script.remove();
      }
    };
    script.onerror = () => {
      script.remove();
      reject(Error('无法加载 Mermaid 绘图插件，请在插件管理中检查安装状态后重试。'));
    };
    document.head.append(script);
  });
  engine = loading;
  loading.catch(() => { if (engine === loading) releaseDiagramEngine(); });
  return loading;
}

export async function renderDiagram(source: string, provider: string) {
  if (typeof document === 'undefined') throw Error('Mermaid 绘图需要桌面或浏览器工作台');
  if (source.length > 100000) throw Error('图形源码上限 100,000 字符');
  if (/%%\s*\{|^\s*---|(?:https?:|data:|javascript:|<img\b|<script\b)/im.test(source))
    throw Error('离线绘图不读取外部资源或图内配置');
  const current = renderer(provider);
  const api = await current,
    id = 'diagram' + crypto.randomUUID().replaceAll('-', '');
  if (engine !== current) throw Error('绘图插件已停止。');
  const result = await api.render(id, source);
  if (engine !== current) throw Error('绘图插件已停止。');
  if (result.svg.length > 4_000_000) throw Error('SVG 超过 4,000,000 字符，请缩小图形');
  return result.svg;
}
