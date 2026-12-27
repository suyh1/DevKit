import { ColorProvider, type ColorProps } from './color/ColorSession';
import ColorConverter from './color/ColorConverter';
import ImagePicker from './color/ImagePicker';
import PaletteDesk from './color/PaletteDesk';
import GradientDesk from './color/GradientDesk';
import ContrastDesk from './color/ContrastDesk';
import MixerDesk from './color/MixerDesk';
import './analysis/reports.css';

const desks = {
  'color-picker': ImagePicker,
  'color-convert': ColorConverter,
  'color-palette': PaletteDesk,
  'color-gradient': GradientDesk,
  'color-contrast': ContrastDesk,
  'color-mix': MixerDesk,
};

export default function ColorWorkbench(props: ColorProps) {
  const Desk = desks[props.mode];
  return (
    <section className="color-workbench report-desk" data-color-tool={props.mode}>
      <ColorProvider {...props}>
        <Desk />
      </ColorProvider>
    </section>
  );
}
