import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { hexColor, type Color, type ColorToolId } from '../colors';
import { saveText } from '../files';
import { copyText } from '../motion-primitives';
import { focusVisible } from '../surface-layout';
import { readColor } from './color-view';

export type ColorProps = {
  mode: ColorToolId;
  headingActions?: ReactNode;
  primary: string;
  onPrimary: Dispatch<SetStateAction<string>>;
  favorites: string[];
  onFavorites: Dispatch<SetStateAction<string[]>>;
};

function useSession(props: ColorProps) {
  const { favorites, onFavorites } = props;
  const [fixed, setFixed] = useState<string>();
  const primary = fixed ?? props.primary;
  const onPrimary: ColorProps['onPrimary'] = fixed === undefined ? props.onPrimary : (next) => {
    setFixed((previous) => typeof next === 'function' ? next(previous ?? props.primary) : next);
  };
  const color = useMemo(() => readColor(primary).color, [primary]);
  const [message, announce] = useState('');
  const [library, setLibrary] = useState(false);
  const [removed, setRemoved] = useState<string[]>();
  const undoButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const libraryEntry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => {
      if (document.activeElement === undoButton.current) focusVisible(closeButton.current);
      setRemoved(undefined);
    }, 12000);
    return () => clearTimeout(timer);
  }, [removed]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => announce(''), 4800);
    return () => clearTimeout(timer);
  }, [message]);
  function saveColor(value: Color) {
    const hex = hexColor(value);
    if (favorites.includes(hex)) return announce(hex + ' 已在收藏中。');
    if (favorites.length >= 40) {
      setLibrary(true);
      requestAnimationFrame(() => focusVisible(closeButton.current));
      return announce('已达 40 色上限，请移除不需要的收藏色后重试。');
    }
    onFavorites((old) => [...old, hex]);
    announce('已收藏 ' + hex + '，保存在本机。');
  }
  async function copy(text: string) {
    try {
      await copyText(text);
      announce(text.length < 40 ? '已复制 ' + text : '已复制到剪贴板。');
    } catch {
      announce('剪贴板不可用，请选中文本手动复制。');
    }
  }
  async function download(text: string, name: string) {
    try {
      return await saveText(text, name);
    } catch (error) {
      return '保存失败，' + (error instanceof Error ? error.message : '请稍后重试。');
    }
  }
  return {
    ...props,
    primary,
    onPrimary,
    linked: fixed === undefined,
    toggleLink: () => {
      setFixed(fixed === undefined ? primary : undefined);
      announce(fixed === undefined ? '本页单独调整主色，其他颜色工具不会跟随。' : '已重新使用共享主色。');
    },
    color,
    message,
    announce,
    library,
    setLibrary,
    libraryEntry,
    undoButton,
    closeButton,
    removed,
    setRemoved,
    saveColor,
    copy,
    download,
  };
}

const ColorSession = createContext<ReturnType<typeof useSession> | null>(null);
export function useColor() {
  const session = useContext(ColorSession);
  if (!session) throw Error('颜色工具未初始化。');
  return session;
}

export function ColorProvider({ children, ...props }: ColorProps & { children: ReactNode }) {
  const session = useSession(props);
  return <ColorSession.Provider value={session}>{children}</ColorSession.Provider>;
}
