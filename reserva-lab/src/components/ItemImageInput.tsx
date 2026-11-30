import React, { useEffect, useMemo } from 'react';

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

interface Props {
  file: File | null;
  currentUrl?: string | null;
  onChange: (file: File | null) => void;
  onError: (message: string) => void;
}

/** Seletor de imagem PNG com pré-visualização. */
export const ItemImageInput: React.FC<Props> = ({ file, currentUrl, onChange, onError }) => {
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!selected) return;
    if (selected.type !== 'image/png') {
      onError('A imagem deve estar no formato PNG');
      return;
    }
    if (selected.size > MAX_IMAGE_BYTES) {
      onError('A imagem deve ter no máximo 2 MB');
      return;
    }
    onChange(selected);
  };

  const shown = previewUrl ?? currentUrl ?? null;

  return (
    <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
      <div
        style={{
          width: 96,
          height: 72,
          border: '1px dashed var(--border)',
          borderRadius: 6,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          fontSize: '0.7rem',
          color: 'var(--muted, #888)',
          flexShrink: 0,
        }}
      >
        {shown ? (
          <img src={shown} alt="Pré-visualização" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        ) : (
          'Sem imagem'
        )}
      </div>
      <div>
        <input type="file" accept="image/png" onChange={handleSelect} />
        <div style={{ fontSize: '0.75rem', marginTop: '0.25rem', opacity: 0.7 }}>PNG de até 2 MB (opcional)</div>
        {file && (
          <button type="button" className="btn btn-outline" style={{ marginTop: '0.5rem', padding: '0.2rem 0.6rem' }} onClick={() => onChange(null)}>
            Descartar nova imagem
          </button>
        )}
      </div>
    </div>
  );
};
