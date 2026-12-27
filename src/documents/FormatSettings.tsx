import { Settings2 } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import SegmentedControl from '../SegmentedControl';
import { useDocuments } from './document-context';

export function FormatSettings() {
  const {
    task: { options, toolId },
    busy,
    wrap,
    toggleWrap,
    option,
  } = useDocuments();
  const indent = !['compact', 'stringify'].includes(options.mode);
  return (
    <ActionPopover
      triggerClassName="secondary-button"
      className="json-editor-settings"
      label="编辑器设置"
      trigger={
        <>
          <Settings2 size={14} />
          {indent ? '缩进 ' + (options.indent || '2') + ' 空格' : '编辑器设置'}
        </>
      }
      keepOpen
    >
      <div className="doc-preferences">
        {toolId === 'sql' && (
          <div className="rp-line">
            <strong>关键字</strong>
            <SegmentedControl
              label="关键字"
              value={options.keywordCase}
              options={[
                { value: 'upper', label: '大写' },
                { value: 'lower', label: '小写' },
                { value: 'preserve', label: '保留原样' },
              ]}
              disabled={busy}
              onChange={(keywordCase) => option({ keywordCase })}
            />
          </div>
        )}
        {indent && (
          <div className="rp-line">
            <strong>整理缩进</strong>
            <SegmentedControl
              label="缩进"
              disabled={busy}
              value={options.indent || '2'}
              options={[
                { value: '2', label: '2 空格' },
                { value: '4', label: '4 空格' },
              ]}
              onChange={(value) => option({ indent: value })}
            />
          </div>
        )}
        <label className="rp-line">
          <input type="checkbox" checked={wrap} onChange={toggleWrap} />
          自动换行
        </label>
      </div>
    </ActionPopover>
  );
}
