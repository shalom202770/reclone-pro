import React from 'react';
import { ArrowLeft, ArrowLeftRight, ArrowRight, FolderSync } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

/**
 * The narrow column between the two panes (like Air Explorer): plain square buttons, no captions.
 * Each arrow copies what is selected in the pane it starts from. Panes are laid out right to left, so pane 0 is on the right:
 *   ←  copies pane 0 (right) to pane 1 (left)        →  copies pane 1 (left) to pane 0 (right)
 * Shift + click moves instead of copying (also in the right-click menu of the files).
 */
export const PaneBridge = ({ selected, onSend, onCompare, onSync }: {
  selected: [number, number];
  onSend: (from: 0 | 1, op: 'copy' | 'move') => void;
  onCompare: () => void;
  onSync: () => void;
}) => {
  const { t } = useTranslation();

  const Btn = ({ label, onClick, disabled, children }: { label: string; onClick: (e: React.MouseEvent) => void; disabled?: boolean; children: React.ReactNode }) => (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex h-9 w-9 items-center justify-center rounded-md border border-white/[0.14] text-zinc-300 transition-colors enabled:hover:border-white/30 enabled:hover:bg-white/[0.08] enabled:hover:text-white enabled:active:bg-white/[0.12] disabled:opacity-[0.55]"
    >
      {children}
    </button>
  );

  return (
    <div className="flex w-[52px] shrink-0 flex-col items-center justify-center gap-2 border-x border-white/[0.08] rc-bg-side" role="group" aria-label={t('browser.bridgeTitle')}>
      <Btn label={t('browser.copyToLeft')} disabled={selected[0] === 0} onClick={(e) => onSend(0, e.shiftKey ? 'move' : 'copy')}><ArrowLeft size={17} strokeWidth={1.6} /></Btn>
      <Btn label={t('browser.copyToRight')} disabled={selected[1] === 0} onClick={(e) => onSend(1, e.shiftKey ? 'move' : 'copy')}><ArrowRight size={17} strokeWidth={1.6} /></Btn>
      <div className="my-1 h-px w-5 bg-white/[0.12]" />
      <Btn label={t('uiTools.compareTitle')} onClick={onCompare}><ArrowLeftRight size={16} strokeWidth={1.6} /></Btn>
      <Btn label={t('sync.button')} onClick={onSync}><FolderSync size={16} strokeWidth={1.6} /></Btn>
    </div>
  );
};
export default PaneBridge;
