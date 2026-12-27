import { LargeReportButton } from '../analysis/LargeReportDialog';
import { largeReports } from '../analysis/large-reports';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { toolClient } from '../tool-clients';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { locationScroll } from './source-range';
import type { Task } from '../workbench';
import { canFocusResult, useContentWidth } from '../surface-layout';
import { DocumentContext, type DocumentProps, type DocumentRole, type DocumentState } from './document-context';
import JsonDocuments from './JsonDocuments';
import ConfigurationDocuments from './ConfigurationDocuments';
import XmlDocuments from './XmlDocuments';
import CsvImportDocuments from './CsvImportDocuments';
import CsvExportDocuments from './CsvExportDocuments';
import PathDocuments from './PathDocuments';
import SchemaDocuments from './SchemaDocuments';
import SettingDocuments from './SettingDocuments';
import LinesDocuments from './LinesDocuments';
import MarkdownDocuments from './MarkdownDocuments';
import IgnoreDocuments from './IgnoreDocuments';
import ChangelogDocuments from './ChangelogDocuments';
import SyntaxDocuments from './SyntaxDocuments';
import TypeDocuments from './TypeDocuments';
import SampleDocuments from './SampleDocuments';
import SqlDocuments from './SqlDocuments';
import HttpDocuments from './HttpDocuments';
import StatusDocuments from './StatusDocuments';
import VersionDocuments from './VersionDocuments';
import MessageDocuments from './MessageDocuments';
import CodecDocuments from './CodecDocuments';
import AddressDocuments from './AddressDocuments';
import QueryDocuments from './QueryDocuments';
import InvisibleDocuments from './InvisibleDocuments';
import LintDocuments from './LintDocuments';
import TemplateDocuments from './TemplateDocuments';
import LogDocuments from './LogDocuments';
import RouteDocuments from './RouteDocuments';
import RiskDocuments from './RiskDocuments';
import TraceDocuments from './TraceDocuments';
import DiffDocuments from './DiffDocuments';
import RegexDocuments from './RegexDocuments';
import NamingDocuments from './NamingDocuments';
import StatsDocuments from './StatsDocuments';
import IntervalDocuments from './IntervalDocuments';
import RecurrenceDocuments from './RecurrenceDocuments';
import TimeDocuments from './TimeDocuments';
import RadixDocuments from './RadixDocuments';
import CronDocuments from './CronDocuments';
import SubnetDocuments from './SubnetDocuments';
import SnowflakeDocuments from './SnowflakeDocuments';
import PolicyDocuments from './PolicyDocuments';
import OtpDocuments from './OtpDocuments';
import StateDocuments from './StateDocuments';
import DigestDocuments from './DigestDocuments';
import PasswordDocuments from './PasswordDocuments';
import TokenDocuments from './TokenDocuments';
import IdentifierDocuments from './IdentifierDocuments';
import UlidDocuments from './UlidDocuments';
import PermissionDocuments from './PermissionDocuments';
import DesignDocuments from './DesignDocuments';
import GridDocuments from './GridDocuments';
import UnitDocuments from './UnitDocuments';
import ReproDocuments from './ReproDocuments';
import '../analysis/reports.css';
import './documents.css';

const views = {
  'css-unit': UnitDocuments,
  'css-grid': GridDocuments,
  'tokens': DesignDocuments,
  'chmod': PermissionDocuments,
  'ulid': UlidDocuments,
  'uuid': IdentifierDocuments,
  'jwt': TokenDocuments,
  'password': PasswordDocuments,
  'hash': DigestDocuments,
  'hmac': DigestDocuments,
  'state-rbac-verify': StateDocuments,
  'otp-debug': OtpDocuments,
  'cors-csp': PolicyDocuments,
  'snowflake': SnowflakeDocuments,
  'ipv4': SubnetDocuments,
  'cron': CronDocuments,
  'radix': RadixDocuments,
  'timestamp': TimeDocuments,
  'rrule': RecurrenceDocuments,
  'intervals': IntervalDocuments,
  'text-stats': StatsDocuments,
  'text': NamingDocuments,
  'regex': RegexDocuments,
  'diff': DiffDocuments,
  'trace-stitch': TraceDocuments,
  'secret-scan': RiskDocuments,
  'route-match': RouteDocuments,
  'log-analyze': LogDocuments,
  'template-render': TemplateDocuments,
  'markdown-lint': LintDocuments,
  'invisible': InvisibleDocuments,
  'query-string': QueryDocuments,
  'url-inspect': AddressDocuments,
  base64: CodecDocuments,
  gzip: CodecDocuments,
  html: CodecDocuments,
  url: CodecDocuments,
  unicode: CodecDocuments,

  'http-raw': MessageDocuments,
  'semver': VersionDocuments,
  'http-status': StatusDocuments,
  'http-code': HttpDocuments,
  'sql': SqlDocuments,
  'type-json': SampleDocuments,
  'json-code': TypeDocuments,
  'ast-search': SyntaxDocuments,
  changelog: ChangelogDocuments,
  'git-ignore': IgnoreDocuments,
  'markdown-table': MarkdownDocuments,
  'json-lines': LinesDocuments,
  properties: SettingDocuments,
  env: SettingDocuments,
  'json-schema': SchemaDocuments,
  'json-path': PathDocuments,
  'json-csv': CsvExportDocuments,
  'csv-json': CsvImportDocuments,
  xml: XmlDocuments,
  yaml: ConfigurationDocuments,
  'repro-anonymize': ReproDocuments,
  json: JsonDocuments,
};

export default function DocumentDesk(props: DocumentProps) {
  const { task, onMaximize, onEdit, saveUndo, busy, onRun } = props;
  const root = useRef<HTMLDivElement>(null);
  const width = useContentWidth(root);
  const narrow = width < 900;
  const ready = task.status === 'success';
  const [maximized, setMaximized] = useState<DocumentRole>();
  const inFocus = maximized !== undefined;
  const keepPosition = useRef(false);
  const [rerun, setRerun] = useState<number>();
  const viewsRef = useRef<Partial<Record<DocumentRole, EditorView | null>>>({});
  const [focus, setFocus] = useState<{ side: DocumentRole; offset?: number; automatic?: boolean }>();
  const previous = useRef(task.status);
  const opener = useRef<HTMLElement | null>(null);

  function edit(patch: Partial<Task>, check = false) {
    if (busy) return;
    saveUndo();
    onEdit(patch);
    if (check) {
      keepPosition.current = true;
      setRerun((task.revision ?? 0) + 1);
    }
  }
  function option(patch: Record<string, string>, check = false) {
    if (busy) return;
    const options = { ...task.options, ...patch };
    if (check) edit({ options }, true);
    else onEdit({ options });
  }
  function focusDocument(side: DocumentRole, offset?: number) {
    if (maximized && maximized !== side) setMaximized(undefined);
    setFocus({ side, offset });
  }
  function maximize(side: DocumentRole, offset?: number) {
    if (maximized !== side) {
      if (!maximized) opener.current = document.activeElement as HTMLElement;
      setMaximized(side);
      setFocus({ side, offset });
    } else {
      const scroll = viewsRef.current[side]?.scrollDOM;
      // A shorter restored pane should still show the last line when
      // the user was reading the end of a long document.
      const atEnd = scroll && scroll.scrollTop > 0 &&
        scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 1;
      setMaximized(undefined);
      requestAnimationFrame(() => {
        if (atEnd && scroll === viewsRef.current[side]?.scrollDOM && scroll.clientHeight) {
          scroll.scrollTop = scroll.scrollHeight;
        }
        const previous = opener.current;
        const current = root.current?.querySelector<HTMLButtonElement>(`[data-maximize-side="${side}"]`);
        const target = previous?.getClientRects().length ? previous : current;
        target?.focus({ preventScroll: true });
      });
    }
  }
  function attach(role: DocumentRole, view: EditorView | null) {
    if (role === 'input') props.bindInput(view);
    viewsRef.current[role] = view;
  }
  useLayoutEffect(() => {
    if (!inFocus) return;
    const pane = root.current?.closest<HTMLElement>('.task-pane');
    const scroll = root.current?.querySelector<HTMLElement>('.rp-scroll');
    const top = pane?.scrollTop ?? 0,
      inner = scroll?.scrollTop ?? 0;
    onMaximize?.(task.id, true);
    if (pane) pane.scrollTop = 0;
    if (scroll) scroll.scrollTop = 0;
    return () => {
      onMaximize?.(task.id, false);
      requestAnimationFrame(() => {
        if (pane?.isConnected) pane.scrollTop = top;
        if (scroll?.isConnected) scroll.scrollTop = inner;
      });
    };
  }, [inFocus, task.id, onMaximize]);
  useEffect(() => {
    if (rerun === undefined) return;
    setRerun(undefined);
    if (rerun === task.revision && !busy) onRun();
  }, [rerun, task.revision]);
  useLayoutEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      const block = root.current?.querySelector<HTMLElement>('.' + focus.side + '-card:not([hidden])');
      if (!block?.getClientRects().length || (focus.automatic && !canFocusResult(root.current))) {
        setFocus(undefined);
        return;
      }
      const view = viewsRef.current[focus.side];
      if (view?.dom.getClientRects().length) {
        if (focus.offset != null) {
          const pos = Math.min(view.state.doc.length, Math.max(0, focus.offset));
          // Use the mounted editor's class to preserve lazy CodeMirror loading.
          const Editor = view.constructor as typeof EditorView;
          const scroll = locationScroll(view.scrollDOM, view.lineBlockAt(pos), pos);
          view.dispatch({ selection: { anchor: pos }, effects: Editor.scrollIntoView(pos, scroll) });
        }
        view.focus();
      } else block.focus({ preventScroll: true });
      block.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      setFocus(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, maximized]);
  useLayoutEffect(() => {
    if (previous.current === task.status) return;
    previous.current = task.status;
    if (task.status === 'error') {
      keepPosition.current = false;
      setMaximized(undefined);
      requestAnimationFrame(() => root.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' }));
    } else if (ready) {
      // Re-evaluating a setting in an open popover must not eject the user from the editor.
      if (!keepPosition.current || !root.current?.querySelector(':popover-open')) setMaximized(undefined);
      if (narrow && !keepPosition.current) setFocus({ side: 'output', automatic: true });
      keepPosition.current = false;
    }
  }, [task.status]);
  const Context: DocumentState = {
    ...props,
    narrow,
    ready,
    width,
    edit,
    option,
    maximize,
    maximized,
    attach,
    focusDocument,
  };
  const View = views[task.toolId as keyof typeof views];
  const PluginDocument = toolClient(task.toolId)?.Document;
  return (
    <DocumentContext.Provider value={Context}>
      <div
        ref={root}
        className="text-workbench report-desk document-desk"
        data-tool={task.toolId}
        data-compact={narrow || undefined}
        data-full={maximized}
        data-narrow={narrow || undefined}
        data-focus={maximized}
        onKeyDown={(e) => {
          if (
            e.key === 'Escape' &&
            maximized &&
            !e.defaultPrevented &&
            !e.nativeEvent.isComposing &&
            e.target instanceof Element &&
            e.currentTarget.contains(e.target) &&
            !e.target.closest('dialog[open], :popover-open') &&
            // Native popovers can already be open while focus is still on the trigger.
            !e.currentTarget.querySelector(':popover-open')
          ) {
            e.stopPropagation();
            maximize(maximized);
          }
        }}
      >
        {PluginDocument ? (
          <PluginDocument
            Frame={DocumentFrame} Pair={DocumentPair} Code={DocumentCode}
            task={task} busy={busy} ready={ready} width={width} narrow={narrow} maximized={maximized}
            copy={props.copy} download={props.download} onNotice={props.onNotice}
            edit={edit} option={option} focusDocument={focusDocument} options={props.options}
            openInput={busy ? undefined : () => props.inputFile.current?.click()}
            status={props.status} onSample={busy ? undefined : props.onSample} run={props.run}
            resultRouting={props.resultRouting} routes={props.routes} renderOptions={props.renderOptions}
            largeReport={largeReports.has(task.toolId)
              ? <LargeReportButton id={task.toolId} preset={task.options} /> : undefined}
          />
        ) : View && <View />}
      </div>
    </DocumentContext.Provider>
  );
}
