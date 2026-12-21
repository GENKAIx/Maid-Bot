import "../../desktop/renderer/groupicons.js";

declare global {
  var MAID_GROUP_ICONS: Readonly<Record<string, { label: string; path: string; open?: string }>>;
}

const icons = globalThis.MAID_GROUP_ICONS;
const iconKey = (name?: string) => name && Object.hasOwn(icons, name) ? name : "folder";

export function GroupIcon({ icon, open, size = 16, color }: { icon?: string; open?: boolean; size?: number; color?: string }) {
  const key = iconKey(icon), glyph = icons[key];
  return <svg className="group-icon" data-icon={key} color={color} width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={open && glyph.open ? glyph.open : glyph.path} />
  </svg>;
}

export function GroupIconPicker({ icon, color, onChange, disabled }: {
  icon?: string; color?: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const selected = iconKey(icon);
  return <div className="group-icon-picker" role="group" aria-label="Значок группы">
    <span>Значок <small>· {icons[selected].label}</small></span>
    <div>
      {Object.entries(icons).map(([key, { label }]) =>
        <button key={key} type="button" aria-label={label} title={label} disabled={disabled}
          aria-pressed={key === selected} style={{ color: key === selected ? color : undefined }} onClick={() => onChange(key)}>
          <GroupIcon icon={key} size={18} />
        </button>)}
    </div>
  </div>;
}
