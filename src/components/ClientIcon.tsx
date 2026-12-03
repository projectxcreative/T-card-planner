import { useRef, useState } from 'react';
import { CLIENT_ICON_EMOJI_MAX, isClientIcon } from '../types';
import { Popover } from './clientTable/ClientTable';

/** A client's badge: their logo or emoji on their colour, or just the colour. */
export function ClientBadge({ colour, icon, size = 28 }: { colour: string; icon?: string | null; size?: number }) {
  const image = icon?.startsWith('data:image/');
  return (
    <span
      className={`client-badge${image ? ' is-image' : ''}`}
      style={{ background: image ? '#fff' : colour, width: size, height: size, fontSize: Math.round(size * 0.6), borderColor: colour }}
      aria-hidden
    >
      {image ? <img src={icon!} alt="" /> : icon || null}
    </span>
  );
}

const SUGGESTIONS = ['☕', '🌳', '🏠', '🛍️', '📦', '🎨', '📸', '🍰', '🍷', '⚽', '🚲', '💼', '🏥', '🎓', '🌿', '⭐'];
const ICON_PX = 128;

/** Shrinks an uploaded logo to a small square image, so it can be stored
 *  with the client and shown on their board without a separate upload. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('not an image'));
      i.src = url;
    });
    const scale = Math.min(1, ICON_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const png = canvas.toDataURL('image/png');
    return png.length <= 150_000 ? png : canvas.toDataURL('image/webp', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The badge as a button: change the client's colour, pick an emoji, or
 *  upload a logo. The client sees the same badge on their board. */
export function ClientIconPicker(props: {
  name: string;
  colour: string;
  icon?: string | null;
  onChange: (patch: { colour?: string; icon?: string | null }) => void;
}) {
  const { name, colour, icon, onChange } = props;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const emoji = icon && !icon.startsWith('data:') ? icon : '';

  return (
    <>
      <button
        type="button"
        className="client-badge-btn"
        title="Colour and icon"
        aria-label={`Colour and icon for ${name}`}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <ClientBadge colour={colour} icon={icon} size={30} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={280}>
          <h4 className="ct-pop-title">Colour and icon</h4>
          <p className="ct-note">Shown next to the client's name, here and on their board.</p>
          <label className="ct-field client-icon-row">
            Colour
            <input type="color" className="cat-colour" value={colour} onChange={(e) => onChange({ colour: e.target.value })} />
          </label>
          <span className="ct-field-label">Emoji</span>
          <div className="client-emoji-grid">
            {SUGGESTIONS.map((e) => (
              <button key={e} type="button" className={e === emoji ? 'is-on' : ''} onClick={() => onChange({ icon: e })} aria-label={`Use ${e}`}>
                {e}
              </button>
            ))}
          </div>
          <input
            className="ct-text"
            value={emoji}
            maxLength={CLIENT_ICON_EMOJI_MAX}
            placeholder="Or type or paste any emoji"
            aria-label="Emoji"
            onChange={(e) => onChange({ icon: e.target.value.trim() || null })}
          />
          <div className="ct-editor-actions">
            <button type="button" className="ghost" onClick={() => file.current?.click()}>
              Upload a logo…
            </button>
            {icon && (
              <button type="button" className="ghost" onClick={() => onChange({ icon: null })}>
                No icon
              </button>
            )}
          </div>
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const data = await shrink(f);
                if (!isClientIcon(data)) throw new Error('too big');
                setProblem(null);
                onChange({ icon: data });
              } catch {
                setProblem("That image couldn't be used. Try a PNG or JPG.");
              }
            }}
          />
          {problem && <p className="ct-note is-bad">{problem}</p>}
        </Popover>
      )}
    </>
  );
}
