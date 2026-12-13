import {parseCsv} from './practical';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { AppWindow, Braces, Code2, FileImage, FolderArchive, Images, X, ArrowRight, Copy, Download, FlaskConical, Square, Upload, Undo2 } from 'lucide-react';
import * as keys from './platform-keys';
import details from './FloatingDetails';
import * as text from './TextControl';
import extra from './analysis/UpgradePanel';
import * as primitives from './motion-primitives';
import * as motion from './Motion';
import segmented from './SegmentedControl';
import * as files from './files';

export const toolBindings = {
  'devkit:branding': {appIcon:new URL('../app-icon.svg',import.meta.url).href},
  'devkit:practical': {parseCsv},
  'devkit:react': React, 'devkit:react/jsx-runtime': jsx, 'devkit:icons': { AppWindow, Braces, Code2, FileImage, FolderArchive, Images, X, ArrowRight, Copy, Download, FlaskConical, Square, Upload, Undo2 },
  'devkit:platform-keys': keys, 'devkit:FloatingDetails': details, 'devkit:TextControl': text,
  'devkit:analysis/UpgradePanel': extra, 'devkit:motion-primitives': primitives, 'devkit:Motion': motion,
  'devkit:SegmentedControl': segmented, 'devkit:files': files,
};
