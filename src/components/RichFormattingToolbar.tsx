import React, { useState } from 'react';
import {
  CheckSquare,
  Clock,
  Code2,
  FileAudio,
  FileText,
  Image as ImageIcon,
  Link2,
  List,
  ListOrdered,
  Minus,
  Paintbrush,
  Plus,
  Quote,
  Table,
  Type,
  X,
} from 'lucide-react';
import { EditorMode } from '../types/models';
import { AVAILABLE_FONTS } from '../constants/theme';

interface RichFormattingToolbarProps {
  editorMode: EditorMode;
  currentFont: string;
  currentFontSizeSp: number;
  onFormatAction: (snippet: string, wrapPair?: [string, string]) => void;
  onFontChange: (font: string) => void;
  onFontSizeChange: (size: number) => void;
  onAddPhoto: () => void;
  onAddSketch: () => void;
  onAddPdf: () => void;
  onAddAudio: () => void;
  onAddTable: () => void;
  onAddChecklist: () => void;
  onAddCodeBlock: () => void;
  onAddLink: () => void;
}

export function RichFormattingToolbar({
  editorMode,
  currentFont,
  currentFontSizeSp,
  onFormatAction,
  onFontChange,
  onFontSizeChange,
  onAddPhoto,
  onAddSketch,
  onAddPdf,
  onAddAudio,
  onAddTable,
  onAddChecklist,
  onAddCodeBlock,
  onAddLink,
}: RichFormattingToolbarProps) {
  const [showFontModal, setShowFontModal] = useState(false);
  const [showInsertMenu, setShowInsertMenu] = useState(false);

  const insertItems = [
    { label: 'Photo', icon: ImageIcon, action: onAddPhoto },
    { label: 'Sketch', icon: Paintbrush, action: onAddSketch },
    { label: 'PDF', icon: FileText, action: onAddPdf },
    { label: 'Audio', icon: FileAudio, action: onAddAudio },
    { label: 'Table', icon: Table, action: onAddTable },
    { label: 'Checklist', icon: CheckSquare, action: onAddChecklist },
    { label: 'Code', icon: Code2, action: onAddCodeBlock },
    { label: 'Link', icon: Link2, action: onAddLink },
  ];

  return (
    <>
      <div className="relative">
        {showInsertMenu && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => setShowInsertMenu(false)}
              aria-hidden="true"
            />
            <div className="absolute bottom-full left-3 mb-2 z-40 w-64 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#1E1835] p-2 shadow-2xl grid grid-cols-2 gap-1.5 text-[#1C1833] dark:text-[#F0EBF9]">
              {insertItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setShowInsertMenu(false);
                      item.action();
                    }}
                    className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#282046] text-left transition-colors"
                  >
                    <Icon className="h-4 w-4 text-[#673AB7] dark:text-[#B388FF] shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center gap-1 overflow-x-auto border-t border-[#E0D7F4] dark:border-[#362F4A] bg-[#F3EEF9] dark:bg-[#18132B] px-3 py-2 text-[#1C1833] dark:text-[#F0EBF9]">
          <button
            type="button"
            onClick={() => setShowInsertMenu((v) => !v)}
            className="flex items-center gap-1 rounded-lg bg-[#673AB7]/10 dark:bg-[#B388FF]/15 px-2.5 py-1.5 text-xs font-semibold text-[#673AB7] dark:text-[#D1C4E9] hover:bg-[#673AB7]/20 dark:hover:bg-[#B388FF]/25 shrink-0"
            title="Insert block into note"
          >
            <Plus className="h-4 w-4" />
            <span>Add</span>
          </button>

          <div className="mx-1 h-5 w-px bg-[#E0D7F4] dark:bg-[#362F4A] shrink-0" />

          <button
            type="button"
            onClick={() => onFormatAction('**', ['**', '**'])}
            className="rounded-lg px-2.5 py-1.5 text-sm font-bold hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Bold"
          >
            B
          </button>
          <button
            type="button"
            onClick={() => onFormatAction('*', ['*', '*'])}
            className="rounded-lg px-2.5 py-1.5 text-sm italic font-semibold hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Italic"
          >
            I
          </button>
          <button
            type="button"
            onClick={() => onFormatAction('<u>', ['<u>', '</u>'])}
            className="rounded-lg px-2.5 py-1.5 text-sm underline font-semibold hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Underline"
          >
            U
          </button>

          <button
            type="button"
            onClick={() => onFormatAction('- ')}
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Bullet List"
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onFormatAction('1. ')}
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Numbered List"
          >
            <ListOrdered className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onFormatAction('- [ ] ')}
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Inline Checkbox"
          >
            <CheckSquare className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowFontModal(true)}
            className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            title="Font Settings"
          >
            <Type className="h-4 w-4" />
            <span className="hidden sm:inline">{currentFont}</span>
          </button>

          {editorMode === 'ADVANCED' && (
            <>
              <div className="mx-1 h-5 w-px bg-[#E0D7F4] dark:bg-[#362F4A] shrink-0" />
              <button
                type="button"
                onClick={() => onFormatAction('# ')}
                className="rounded-lg px-2 py-1.5 text-xs font-bold hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Heading 1"
              >
                H1
              </button>
              <button
                type="button"
                onClick={() => onFormatAction('## ')}
                className="rounded-lg px-2 py-1.5 text-xs font-bold hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Heading 2"
              >
                H2
              </button>
              <button
                type="button"
                onClick={() => onFormatAction('> ')}
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Quote"
              >
                <Quote className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onFormatAction('```\n\n```', ['```\n', '\n```'])}
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Markdown Code Block"
              >
                <Code2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onFormatAction('\n| Col 1 | Col 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |\n')
                }
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Markdown Table"
              >
                <Table className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onFormatAction(new Date().toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }))
                }
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Insert Date & Time"
              >
                <Clock className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onFormatAction('\n---\n')}
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                title="Horizontal Rule"
              >
                <Minus className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {showFontModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowFontModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h4 className="font-display text-lg font-bold">Editor Font Settings</h4>
              <button
                type="button"
                onClick={() => setShowFontModal(false)}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <div className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                  Font Family
                </div>
                <div className="space-y-1 max-h-56 overflow-y-auto">
                  {AVAILABLE_FONTS.map((font) => (
                    <label
                      key={font}
                      className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] cursor-pointer text-sm"
                    >
                      <input
                        type="radio"
                        name="editor-font"
                        checked={currentFont.toLowerCase() === font.toLowerCase()}
                        onChange={() => onFontChange(font)}
                        className="accent-[#673AB7]"
                      />
                      <span>{font}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  <span>Font Size</span>
                  <span className="tabular-nums font-mono">{Math.round(currentFontSizeSp)} sp</span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={28}
                  step={1}
                  value={currentFontSizeSp}
                  onChange={(e) => onFontSizeChange(Number(e.target.value))}
                  className="w-full accent-[#673AB7]"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowFontModal(false)}
                className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
