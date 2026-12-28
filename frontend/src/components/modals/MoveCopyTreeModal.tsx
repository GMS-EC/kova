import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { ModalShell } from './ModalShell';

interface TreeNodeProps {
  name: string;
  path: string;
  depth: number;
  selectedPath: string;
  onSelect: (path: string) => void;
}

const TreeNode: React.FC<TreeNodeProps> = ({ name, path, depth, selectedPath, onSelect }) => {
  const [expanded, setExpanded] = useState(depth === 0);
  const [children, setChildren] = useState<{ name: string; path: string }[] | null>(null);

  useEffect(() => {
    if (expanded && children === null) {
      api
        .tree(path)
        .then((res) => setChildren(res.folders))
        .catch(() => setChildren([]));
    }
  }, [expanded, children, path]);

  const isSelected = selectedPath === path;

  return (
    <div>
      <div
        style={{ paddingLeft: 10 + depth * 16 }}
        onClick={() => onSelect(path)}
        className={`flex items-center gap-1.5 py-1.5 pr-2 rounded-lg cursor-pointer text-[13px] ${
          isSelected
            ? 'bg-[var(--bg-active)] text-[var(--primary)] font-semibold'
            : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          className="p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        <Folder className="w-4 h-4 text-[var(--primary)] shrink-0" />
        <span className="truncate">{name}</span>
      </div>
      {expanded && children && children.length > 0 && (
        <div>
          {children.map((ch) => (
            <TreeNode
              key={ch.path}
              name={ch.name}
              path={ch.path}
              depth={depth + 1}
              selectedPath={selectedPath}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
};

interface MoveCopyTreeModalProps {
  mode: 'move' | 'copy';
  rootDir: string;
  initialPath: string;
  count: number;
  onConfirm: (destination: string) => void;
  onClose: () => void;
}

export const MoveCopyTreeModal: React.FC<MoveCopyTreeModalProps> = ({
  mode,
  rootDir,
  initialPath,
  count,
  onConfirm,
  onClose,
}) => {
  const { t } = useI18n();
  const [selected, setSelected] = useState(initialPath || rootDir);

  return (
    <ModalShell
      title={mode === 'move' ? t('Mover {n} elemento(s) a...', { n: count }) : t('Copiar {n} elemento(s) a...', { n: count })}
      onClose={onClose}
      maxWidth="max-w-md"
    >
      <div className="border border-[var(--border-subtle)] rounded-2xl p-2 max-h-72 overflow-y-auto bg-[var(--bg-canvas)] mb-4">
        <TreeNode name="Root" path={rootDir} depth={0} selectedPath={selected} onSelect={setSelected} />
      </div>

      <p className="text-[12px] text-[var(--text-secondary)] truncate mb-4">
        {t('Destino:')} <span className="font-mono text-[var(--text-primary)]">{selected}</span>
      </p>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-full text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          {t('Cancelar')}
        </button>
        <button
          type="button"
          onClick={() => {
            onConfirm(selected);
            onClose();
          }}
          className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13.5px] font-medium"
        >
          {mode === 'move' ? t('Mover aquí') : t('Copiar aquí')}
        </button>
      </div>
    </ModalShell>
  );
};
