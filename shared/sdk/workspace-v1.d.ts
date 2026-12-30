// Stable public workspace API v1. Keep this file independent of implementation modules.
// The host type-checks its adapters against this contract, and plugins pin an offline copy.

declare module 'devkit:v1/timestamp' {
  export function localFileTimestamp(date?: Date, timeZone?: string): string;
}

declare module 'devkit:v1/CodeEditor' {
  export type EditorLanguage = 'json' | 'javascript' | 'typescript' | 'html' | 'xml' | 'java' | 'css' | 'yaml' | 'toml' | 'shell' | 'sql' | 'markdown' | 'diff' | 'text';
  export type CodeEditorProps = {
      onReady?: (view: import('@codemirror/view').EditorView | null) => void;
      value: string;
      onChange?: (value: string) => void;
      label: string;
      language?: EditorLanguage;
      readOnly?: boolean;
      wrap?: boolean;
      placeholder?: string;
      tabSize?: number;
  };
  export default function CodeEditor(props: CodeEditorProps): import("react").JSX.Element;
}

declare module 'devkit:v1/Confirmation' {
  import type { ReactNode } from 'react';
  type Options = {
      title: string;
      detail: ReactNode;
      confirm: string;
      cancel?: string;
      primary?: boolean;
      slide?: boolean;
      context?: string;
      dismissOnly?: boolean;
      alternative?: {
          label: string;
          choose: () => void;
      };
  };
  type Request = (options: Options) => Promise<boolean>;
  export function useConfirmation(): Request;
  export function useBeforeUnload(dirty: boolean): void;
}

declare module 'devkit:v1/FileMeta' {
  export function OverflowName({ name }: {
      name: string;
  }): import("react").JSX.Element;
  export default function FileMeta({ name, encoding }: {
      name: string;
      encoding: string;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/FloatingDetails' {
  import { type DetailsHTMLAttributes } from 'react';
  export default function FloatingDetails({ children, className, onToggle, panelTitle, ...props }: DetailsHTMLAttributes<HTMLDetailsElement> & {
      panelTitle?: string;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/JsonViewer' {
  import { type ReactNode } from 'react';
  import type { JsonNode } from 'devkit:v1/json';
  type CopyValue = (value: string) => void;
  type ViewerProps = {
      node: JsonNode;
      text: string;
      onCopy?: CopyValue;
      initialView?: string;
      format?: boolean;
      onModeChange?: (mode: string) => void;
      label?: string;
  };
  export const JsonViewer: import("react").NamedExoticComponent<ViewerProps>;
  export function JsonValuePreview({ text, children }: {
      text: string;
      children: ReactNode;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/Motion' {
  import type { ButtonHTMLAttributes } from "react";
  export const MotionButton: import("react").ForwardRefExoticComponent<ButtonHTMLAttributes<HTMLButtonElement> & {
      busy?: boolean;
      outcome?: "success" | "error" | "";
      variant?: "copy" | "action";
      trackBusy?: boolean;
  } & import("react").RefAttributes<HTMLButtonElement>>;
}

declare module 'devkit:v1/OpsEditor' {
  import type { ComponentProps, ReactNode } from 'react';
  type Operation = () => Promise<void>;
  type FieldProps = {
      name: string;
      label: ReactNode;
      full?: boolean;
      action?: ReactNode;
      placeholder?: string;
  };
  export function EditorInput({ label, name, full, action, placeholder, ...props }: ComponentProps<'input'> & FieldProps): import("react").JSX.Element;
  export function EditorTextArea({ label, name, full, placeholder, ...props }: ComponentProps<'textarea'> & FieldProps): import("react").JSX.Element;
  export function EditorAction({ run, children, ...props }: ComponentProps<'button'> & {
      run: Operation;
  }): import("react").JSX.Element;
  export function OpsEditor({ title, draft, close, wide, save, saveLabel, fieldForError, children }: {
      title: string;
      draft: unknown;
      close: () => void;
      wide?: boolean;
      save: Operation;
      saveLabel: string;
      fieldForError?: (message: string) => string | undefined;
      children: ReactNode;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/PathSummary' {
  export function pathSuffix(path: string, others?: string[]): string;
}

declare module 'devkit:v1/ResultPager' {
  export default function ResultPager({ page, pages, onPage, label }: {
      label?: string;
      page: number;
      pages: number;
      onPage: (page: number) => void;
  }): import("react").JSX.Element | null;
}

declare module 'devkit:v1/SegmentedControl' {
  import type { ReactNode } from 'react';
  type Choice<T extends string> = {
      value: T;
      label: string;
      content?: ReactNode;
      disabled?: boolean;
  };
  export default function SegmentedControl<T extends string>({ label, value, options, onChange, disabled, className }: {
      label: string;
      value: T;
      options: Choice<T>[];
      onChange: (value: T) => void;
      className?: string;
      disabled?: boolean;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/SessionDock' {
  import { type ReactNode } from 'react';
  type Pane = 'sessions' | 'tools';
  export function DockButton({ panel, count }: {
      panel: Pane;
      count?: number;
  }): import("react").JSX.Element;
  export function DockTools({ children, target, inline }: {
      children?: ReactNode;
      target?: (node: HTMLDivElement | null) => void;
      inline?: boolean;
  }): import("react").JSX.Element;
  export function SessionToolGroup({ label, children }: {
      label: string;
      children: ReactNode;
  }): import("react").JSX.Element;
  export function SessionTools({ children }: {
      children: ReactNode;
  }): ReactNode;
  export function SessionDock({ full, children }: {
      full: boolean;
      children: ReactNode;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/Skeleton' {
  export default function Skeleton({ kind, label }: {
      kind?: 'editor' | 'projects' | 'list';
      label?: string;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/TextControl' {
  import { type ComponentPropsWithRef } from 'react';
  type Appearance = {
      embedded?: boolean;
  };
  export function TextInput({ embedded, className, ...props }: ComponentPropsWithRef<'input'> & Appearance): import("react").JSX.Element;
  export function TextArea({ embedded, className, ref, ...props }: ComponentPropsWithRef<'textarea'> & Appearance): import("react").JSX.Element;
}

declare module 'devkit:v1/ToastStack' {
  export type NoticeKind = 'success' | 'error' | 'info';
  export type Notify = (message: string, kind?: NoticeKind) => void;
  export type Notice = {
      kind: NoticeKind;
      id: number;
      message: string;
      undo?: () => void;
  };
  export function ToastStack({ items, dismiss }: {
      items: Notice[];
      dismiss: (id: number) => void;
  }): import("react").JSX.Element | null;
}

declare module 'devkit:v1/csv' {
  export function csv(rows: unknown[][]): string;
}

declare module 'devkit:v1/audit' {
  export function auditAction(code: string): string;
  export const auditOutcome: (value: string) => string;
}

declare module 'devkit:v1/catalog' {
  export const workspaceModules: readonly { id: string; name: string; description: string }[];
}

declare module 'devkit:v1/endpoints' {
  export type EndpointDefinition = {
    id: string; name: string; method: string; path: string; requestSchema: string;
    parameters: { name: string; location: 'path' | 'query' | 'header' | 'cookie' }[];
    responses: { status: string; description: string; contentType: string; schema: string; example: string }[];
  };
  export function readEndpoints(): Promise<{ id: string; name: string; endpoints: EndpointDefinition[] }[]>;
}

declare module 'devkit:v1/collaboration' {
  export type CollabModule = string;
  export type PageProps = {
      active: boolean;
      edit: boolean;
  };
  export function isCollabDesktop(): boolean;
  export function collab<T>(module: CollabModule, action: string, input?: unknown): Promise<T>;
  export function useLive<T>(active: boolean, load: () => Promise<T>, interval?: number): {
      value: T | undefined;
      refresh: () => Promise<void>;
      error: string;
  };
  export function useCollabList<T>(module: CollabModule, active: boolean): {
      value: T[] | undefined;
      refresh: () => Promise<void>;
      error: string;
  };
  export function useOperation(): {
      busy: boolean;
      message: string;
      run: (job: () => Promise<void | string>) => Promise<void>;
      clear: () => void;
  };
}

declare module 'devkit:v1/env' {
  export function parseEnvSide(input: string, side: string): Record<string, string>;
}

declare module 'devkit:v1/files' {
  /** Desktop only, from a user gesture. A selected PNG, or null on cancellation. */
  export function captureRegion(): Promise<Blob | null>;
  export function saveBlob(blob: Blob, filename: string): Promise<string>;
  export function saveText(text: string, filename: string, notify?: (message: string, kind: 'info' | 'success') => void): Promise<string>;
  export function readText(file: File, limits?: { maxBytes?: number; maxCharacters?: number }): Promise<{ text: string; encoding: string }>;
}

declare module 'devkit:v1/syntax' {
  export function colorCodeBlocks(blocks: HTMLElement[]): void;
}

declare module 'devkit:v1/connections' {
  export type ConnectionSummary = { id: string; name: string; address: string; mode: string };
  export function connectionSummaries(): Promise<ConnectionSummary[]>;
  export function desktopPlatform(): string | undefined;
  export function hasDesktopConnections(): boolean;
  export type ConnectionAction = 'list' | 'test' | 'ssh-ipv4-fingerprint' | 'ssh-ipv4-enroll' | 'protocol-call'
    | 'clipboard-write' | 'clipboard-write-image' | 'clipboard-read' | 'clipboard-content';
  export function lanRequest<T>(action: ConnectionAction, value?: unknown): Promise<T>;
}

declare module 'devkit:v1/clipboard' {
  export function copyText(text: string): Promise<void>;
}

declare module 'devkit:v1/operations' {
  export type OpsModule = string;
  export const isOpsDesktop: () => boolean;
  export function opsRequest<T>(module: OpsModule, action: string, input?: unknown): Promise<T>;
}

declare module 'devkit:v1/grants' {
  export type VisitorGrant = { name: string; grants: Readonly<Record<string, boolean | undefined>> };
  export function visitorGrants(section: string): Promise<VisitorGrant[]>;
}

declare module 'devkit:v1/forms' {
  export function ModalForm({ children, footer, className, ...props }: React.ComponentProps<"form"> & {
      footer: React.ReactNode;
  }): import("react").JSX.Element;
  export function Modal({ title, description, close, children, footer, draft, busy, active, wide, savedKey, feedback, className, icon, closeLabel, }: {
      title: string;
      description?: string;
      close: () => void;
      children: React.ReactNode;
      footer?: React.ReactNode;
      draft?: unknown;
      busy?: boolean;
      active?: boolean;
      wide?: boolean;
      savedKey?: number;
      feedback?: string;
      className?: string;
      icon?: React.ReactNode;
      closeLabel?: string;
  }): import("react").JSX.Element;
  export function OptionalPanel({ open, title, close, children }: {
      open: boolean;
      title: string;
      close: () => void;
      children: React.ReactNode;
  }): import("react").JSX.Element;
  export function ModalCancel({ children, }: {
      children?: React.ReactNode;
  }): import("react").JSX.Element;
  export function Field({ label, children, }: {
      label: string;
      children: React.ReactNode;
  }): import("react").JSX.Element;
}

declare module 'devkit:v1/related' {
  import type { ReactNode } from 'react';
  type WorkspaceModuleId = string;
  export function workspaceRestriction<P extends WorkspaceModuleId>(page: P, ...required: string[]): string;
  export function useWorkspaceGuard(): <P extends WorkspaceModuleId>(page: P, ...required: string[]) => boolean;
  export function RelatedLink({ page, id, children, onOpen }: {
      page: WorkspaceModuleId;
      id?: string;
      children: ReactNode;
      onOpen?: () => void;
  }): import("react").JSX.Element | null;
  type CreatePage = WorkspaceModuleId;
  export function CreateRelated({ from, page, resource, beforeOpen, children, required }: {
      required?: string;
      beforeOpen?: () => boolean;
      from: WorkspaceModuleId;
      page: CreatePage;
      resource?: string;
      children: ReactNode;
  }): import("react").JSX.Element | null;
  export function useRelatedCreation(page: CreatePage, ready: boolean, open: (from: WorkspaceModuleId, resource?: string) => void): () => boolean;
  export function useWorkspaceFeedback(): (text: string) => void;
}

declare module 'devkit:v1/json' {
  export type JsonNode = {
      raw: string;
      start: number;
      end: number;
      kind: 'object' | 'array' | 'value';
      children: {
          key: string;
          node: JsonNode;
      }[];
  };
  export function jsonTree(text: string, limits?: {
      length: number;
      nodes: number;
      depth?: number;
  }): JsonNode;
}

declare module 'devkit:v1/card' {
  import { type RefObject } from 'react';
  export function useCardLight(grid: RefObject<HTMLDivElement | null>, visible: boolean, selector?: string): void;
}

declare module 'devkit:v1/tools' {
  export function formatJson(input: string, options: {
      mode?: string;
      indent?: string;
  }, maxDepth?: number): string;
  export const tools: readonly { id: string; name: string }[];
}

declare module 'devkit:v1/useDirectoryDetail' {
  export function useDirectoryDetail(label: string): {
      split: {
          ref: (node: HTMLDivElement | null) => (() => void) | undefined;
          'data-detail-open': boolean;
      };
      open: (source: HTMLElement) => void;
      reset: () => void;
      returnToList: () => void;
      back: import("react").JSX.Element;
  };
}

declare module 'devkit:v1/useInputSeed' {
  export type InputSeed = {
      text: string;
      consume?: () => void;
  };
  export function useInputSeed(ready: boolean, seed: InputSeed | undefined, apply: (text: string) => void): void;
}

declare module 'devkit:v1/useNarrowWorkspace' {
  export function useNarrowWorkspace(): boolean;
}

declare module 'devkit:v1/navigation' {
  export type WorkspaceResult = { page: string; id?: string;
      label: string;
      detail: string;
      host?: string;
  };
  export const workspaceHash: (page: string, id?: string) => string;
  export function useWorkspaceResource(page: string): string | undefined;
  export function openWorkspaceLink(page: string, id?: string): void;
  export function ResourceLink({ page, id, compact }: {
      page: string;
      id: string;
      compact?: boolean;
  }): import("react").JSX.Element;
  export function workspaceSearch(pages: string[], add: (results: WorkspaceResult[]) => void, apiProjects?: boolean): Promise<PromiseSettledResult<void>[]>;
}

declare module 'devkit:v1/remote' {
  type SharingServices = Readonly<Record<string, Readonly<Record<string, boolean | undefined>>>>;
  export type RemoteAccess = {
      services?: SharingServices;
      role: "viewer" | "editor" | "owner";
      visitor?: string;
      remoteAdmin?: boolean;
  };
  export const remoteAccess: () => RemoteAccess | null;
  export function workspaceUrl(page: string, action: string): string;
  export function remoteResponse(path: string, options: RequestInit): Promise<Response>;
  export function remoteRequest<T>(module: string, action: string, payload?: unknown, signal?: AbortSignal, options?: {
      keepalive?: boolean;
  }): Promise<T>;
}

declare module 'devkit:v1/HostPathPicker' {
  export type RemoteDirectory = { directory: string; parent: string; truncated: boolean;
    entries: { name: string; path: string; directory: boolean }[] };
  export default function HostPathPicker(props: { name: string; kind: 'directory' | 'file';
    request(directory: string): Promise<RemoteDirectory>; close(): void; select(path: string): void;
    purpose?: string; hint?: string; systemPicker?: () => void }): import('react').JSX.Element;
}

declare module 'devkit:v1/directory' {
  export function measureDirectoryRoom(node: HTMLElement | null): (() => void) | undefined;
}

declare module 'devkit:v1/file-shares' {
  export type PublishedShare = { id: string; name: string; roots: { label: string; directory: boolean }[]; href: string };
  export function fileShareRequest<T>(action: 'get'): Promise<T>;
  export function publishedShares(): Promise<{ shares: PublishedShare[] }>;
}

interface DevKitWorkspaceV1 {
  'devkit:v1/timestamp': typeof import('devkit:v1/timestamp');
  'devkit:v1/CodeEditor': typeof import('devkit:v1/CodeEditor');
  'devkit:v1/Confirmation': typeof import('devkit:v1/Confirmation');
  'devkit:v1/FileMeta': typeof import('devkit:v1/FileMeta');
  'devkit:v1/FloatingDetails': typeof import('devkit:v1/FloatingDetails');
  'devkit:v1/JsonViewer': typeof import('devkit:v1/JsonViewer');
  'devkit:v1/Motion': typeof import('devkit:v1/Motion');
  'devkit:v1/OpsEditor': typeof import('devkit:v1/OpsEditor');
  'devkit:v1/PathSummary': typeof import('devkit:v1/PathSummary');
  'devkit:v1/ResultPager': typeof import('devkit:v1/ResultPager');
  'devkit:v1/SegmentedControl': typeof import('devkit:v1/SegmentedControl');
  'devkit:v1/SessionDock': typeof import('devkit:v1/SessionDock');
  'devkit:v1/Skeleton': typeof import('devkit:v1/Skeleton');
  'devkit:v1/TextControl': typeof import('devkit:v1/TextControl');
  'devkit:v1/ToastStack': typeof import('devkit:v1/ToastStack');
  'devkit:v1/csv': typeof import('devkit:v1/csv');
  'devkit:v1/audit': typeof import('devkit:v1/audit');
  'devkit:v1/catalog': typeof import('devkit:v1/catalog');
  'devkit:v1/endpoints': typeof import('devkit:v1/endpoints');
  'devkit:v1/collaboration': typeof import('devkit:v1/collaboration');
  'devkit:v1/env': typeof import('devkit:v1/env');
  'devkit:v1/files': typeof import('devkit:v1/files');
  'devkit:v1/syntax': typeof import('devkit:v1/syntax');
  'devkit:v1/connections': typeof import('devkit:v1/connections');
  'devkit:v1/clipboard': typeof import('devkit:v1/clipboard');
  'devkit:v1/operations': typeof import('devkit:v1/operations');
  'devkit:v1/grants': typeof import('devkit:v1/grants');
  'devkit:v1/forms': typeof import('devkit:v1/forms');
  'devkit:v1/related': typeof import('devkit:v1/related');
  'devkit:v1/json': typeof import('devkit:v1/json');
  'devkit:v1/card': typeof import('devkit:v1/card');
  'devkit:v1/tools': typeof import('devkit:v1/tools');
  'devkit:v1/useDirectoryDetail': typeof import('devkit:v1/useDirectoryDetail');
  'devkit:v1/useInputSeed': typeof import('devkit:v1/useInputSeed');
  'devkit:v1/useNarrowWorkspace': typeof import('devkit:v1/useNarrowWorkspace');
  'devkit:v1/navigation': typeof import('devkit:v1/navigation');
  'devkit:v1/remote': typeof import('devkit:v1/remote');
  'react': Pick<typeof import('react'), 'createElement' | 'forwardRef' | 'createContext' | 'useContext' | 'Fragment' | 'useCallback' | 'useEffect' | 'useId' | 'useLayoutEffect' | 'useMemo' | 'useRef' | 'useState'>;
  'react-dom': Pick<typeof import('react-dom'), 'createPortal'>;
  'react/jsx-runtime': Pick<typeof import('react/jsx-runtime'), 'Fragment' | 'jsx' | 'jsxs'>;
  'devkit:v1/HostPathPicker': typeof import('devkit:v1/HostPathPicker');
  'devkit:v1/directory': typeof import('devkit:v1/directory');
  'devkit:v1/file-shares': typeof import('devkit:v1/file-shares');
}
