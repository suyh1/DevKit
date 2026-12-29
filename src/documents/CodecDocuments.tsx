import { useLayoutEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Copy, PanelRight } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { experienceFor } from '../tool-experience';
import Base64Files from './Base64Files';
import { ByteInspector, Compression, Entities, UnicodeInspector, UrlInspector, UrlLinks } from './CodecInspector';
import { codecLinks, editorPositions, signed, size, textSize, unchangedEntities, unmatchedSurrogate, type Codec, type Picked } from './codec-links';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import './codecs.css';

const names = {
  base64: ['编码', '解码', '字节检查'],
  url: ['编码', '解码', '分隔符对照'],
  html: ['转义', '解码', '实体转写'],
  unicode: ['转义', '还原', '字符检查'],
  gzip: ['压缩', '解压', '压缩前后'],
};

export default function CodecDocuments() {
  const { task, option, edit, copy, ready, narrow, maximized, busy, focusDocument, width } = useDocuments();
  const { input, options } = task,
    id = task.toolId as Codec;
  const output = ready ? task.output : '';
  const forward = id === 'gzip' ? 'compress' : 'encode';
  const backward = id === 'gzip' ? 'decompress' : 'decode';
  const decode = options.mode === backward;
  const plain = decode ? output : input,
    code = decode ? input : output;
  const labels = experienceFor(id, options);
  const [encodeLabel, decodeLabel, inspector] = names[id];
  const [show, choose] = useState<boolean>();
  const [selection, pick] = useState<Picked>();
  const [side, showSide] = useState('input');
  const single = narrow && id === 'base64' && ready;
  const small = plain.length <= 128 && plain.split('\n', 5).length <= 4 && code.length <= 350;
  const canInspect = id !== 'html' && (id === 'gzip' || plain.length > 0);
  // Keep the selected code unit and its marks stable while the inspector is hidden.
  const linked = ready && canInspect && (show ?? small);
  const inspect = linked && !maximized;
  useLayoutEffect(() => {
    if (!ready) {
      pick(undefined);
      showSide('input');
    } else showSide('output');
  }, [ready]);
  const a = useMemo(() => editorPositions(plain), [plain]);
  const b = useMemo(() => editorPositions(code), [code]);
  const data = useMemo(
    () => (ready && (linked || id === 'html') ? codecLinks(id, plain, code, decode) : null),
    [id, plain, code, decode, ready, linked],
  );
  const current = useMemo(
    () => data?.select(selection ?? { side: 'plain', from: data.initial, to: data.initial }),
    [selection, data],
  );
  const inputSize = useMemo(() => textSize(input, id === 'unicode'), [input, id]);
  const outputSize = useMemo(() => textSize(output, id === 'unicode'), [output, id]);
  const textMarks = useMemo(() => current && a.marks(current.text), [a, current]);
  const tokenMarks = useMemo(() => current && b.marks(current.encoded), [b, current]);
  const unknown = useMemo(() => ready && id === 'html' && decode ? unchangedEntities(input) : [], [ready, id, decode, input]);
  const incomplete = useMemo(() => id === 'unicode' ? unmatchedSurrogate(plain) : undefined, [id, plain]);
  const restrict = id === 'url' ? 'percent' : id === 'unicode' ? 'unicode' : id === 'html' ? 'entity' : undefined;
  const panel = (source: boolean) => {
    const decodedText = source !== decode;
    const doc = source ? 'input' : 'output';
    const title = labels[doc];
    const stats = source ? inputSize : outputSize;
    const pos = decodedText ? a : b;
    const value = source ? input : output;
    const lengthDifference =
      id === 'unicode' ? outputSize.units - inputSize.units : outputSize.characters - inputSize.characters;
    return (
      <DocumentCode
        side={doc}
        title={title}
        hidden={single && side !== doc}
        language={decodedText && id === 'html' ? 'html' : 'text'}
        unit={decodedText ? undefined : restrict}
        placeholder={source ? '粘贴或拖入' + title : undefined}
        marks={decodedText ? textMarks : tokenMarks}
        onCursor={(from, to) => {
          if (!ready || id === 'gzip') return;
          pick({ side: decodedText ? 'plain' : 'code', from: pos.source(from), to: pos.source(to) });
        }}
        actions={
          source && (
            <button type="button" className="text-button" disabled={!input} onClick={() => copy(input)}>
              <Copy size={14} />
              复制原文
            </button>
          )
        }
        copyLabel={'复制完整' + title}
        footer={
          <>
            <span>
              {id === 'unicode'
                ? size(stats.count) + ' 个字符簇 · ' + size(stats.units) + ' 个 UTF-16 码元'
                : size(stats.characters) + ' 字符' + (decodedText ? ' · ' + size(stats.bytes) + ' 字节' : '')}
            </span>
            {!source && id !== 'gzip' && (
              <span>
                比输入 {signed(lengthDifference)} {id === 'unicode' ? '码元' : '字符'}
              </span>
            )}
            {current && selection && selection.to > selection.from && (
              <button
                type="button"
                className="text-button"
                onClick={() => copy(decodedText ? current.value : current.token)}
              >
                复制{id === 'html' ? decodedText ? '选中明文' : '选中实体串' : decodedText ? '选中文字' : '选中编码块'}
              </button>
            )}
            {!source && value.length > 2_000_000 && <span>超过 200 万字符回填上限，仍可导出完整结果。</span>}
            {!source && (
              <button
                type="button"
                className="text-button rp-end"
                disabled={value.length > 2_000_000}
                title={value.length > 2_000_000 ? '结果超过输入上限' : '用当前结果反向转换，原输入可撤销'}
                onClick={() =>
                  edit(
                    {
                      input: value,
                      options: { ...options, mode: decode ? forward : backward },
                      fileName: undefined,
                      encoding: undefined,
                    },
                    true,
                  )
                }
              >
                <ArrowLeftRight size={14} />
                反向转换
              </button>
            )}
          </>
        }
        body={!source && !output ? <div className="empty-state codec-empty">处理完成，结果为空</div> : undefined}
      />
    );
  };
  const details =
    data && current
      ? {
          index: data,
          current,
          select: (at: number) => {
            pick({ side: 'plain' as const, from: at, to: at + 1 });
            showSide(decode ? 'output' : 'input');
          },
        }
      : null;
  const cards =
    inspect && id === 'gzip' ? (
      <Compression plain={plain} code={code} short />
    ) : inspect && details ? (
      id === 'base64' ? (
        <ByteInspector {...details} />
      ) : id === 'unicode' ? (
        <UnicodeInspector {...details} />
      ) : (
        <UrlInspector plain={plain} {...details} />
      )
    ) : null;
  const longPair = ready && !single && !inspect && !small && !['gzip', 'url'].includes(id);
  return (
    <DocumentFrame
      settings={
        <>
          <SegmentedControl
            label="转换方向"
            value={options.mode}
            disabled={busy}
            className="field-mode"
            options={[
              { value: forward, label: encodeLabel },
              { value: backward, label: decodeLabel },
            ]}
            onChange={(mode) => {
              if (mode !== options.mode) option({ mode });
            }}
          />
          {id === 'base64' && <Base64Files />}
          {id === 'url' && <span className="codec-hint">URL 解码保留加号</span>}
          {id === 'gzip' && (
            <span className="codec-hint">{decode ? 'Base64 → GZip → UTF-8' : 'UTF-8 → GZip → Base64'}</span>
          )}
        </>
      }
      inputLabel={labels.input}
      outputLabel={labels.output}
      onShow={(role) => {
        showSide(role);
      }}
      footer={
        single ? (
          <SegmentedControl
            label="当前文档"
            value={side}
            onChange={(value) => {
              showSide(value);
              focusDocument(value === 'input' ? 'input' : 'output');
            }}
            options={[
              { value: 'input', label: labels.input },
              { value: 'output', label: labels.output },
            ]}
          />
        ) : undefined
      }
      allowLayout={longPair && width >= 800}
      extra={
        ready &&
        canInspect && (
          <button type="button" className="text-button" aria-expanded={inspect} onClick={() => choose(!inspect)}>
            <PanelRight size={14} />
            {inspect ? '收起' : '展开'}
            {inspector}
          </button>
        )
      }
      description={!maximized && (
        <>
          {details && id === 'html' && <Entities plain={plain} code={code} {...details} />}
          {unknown.length > 0 && (
            <div className="rp-line codec-entities">
              <strong>{unknown.length} 处未知实体按原样保留</strong>
              {unknown.slice(0, 3).map(row => (
                <button key={row.offset} type="button" className="text-button"
                  onClick={() => focusDocument('input', b.doc(row.offset))}>
                  {row.token.slice(0, 28)} · 偏移 {row.offset}
                </button>
              ))}
              {unknown.length > 3 && <span>只列前 3 处</span>}
            </div>
          )}
          {incomplete !== undefined && (
            <div className="rp-line" role="alert">
              UTF-16 偏移 {incomplete} 处的代理项不完整，请补全或移除该字符。
              {(!decode || data) && <button type="button" className="text-button"
                onClick={() => focusDocument('input', decode && data ? b.doc(data.map[incomplete]) : a.doc(incomplete))}>
                定位原文
              </button>}
            </div>
          )}
        </>
      )}
      help={
        <p>
          {labels.hint}
          {id === 'gzip' && '解压限 4,000,000 字节。'}
        </p>
      }
    >
      <div className="codec-layout" data-reader={!!cards && width >= 910}>
        <DocumentPair single={!longPair} className="codec-pair" initialRatio={id === 'html' ? 40 : 46}>
          {panel(true)}
          {ready && panel(false)}
        </DocumentPair>
        {cards}
      </div>
      {ready && !inspect && !maximized && id === 'gzip' && <Compression plain={plain} code={code} short={false} />}
      {ready && !inspect && !maximized && id === 'url' && <UrlLinks source={plain} />}
    </DocumentFrame>
  );
}
