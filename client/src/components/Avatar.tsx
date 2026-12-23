interface AvatarProps {
  name: string;
  avatarUrl: string | null;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
}

const sizeClass = { sm: 'w-9 text-xs', md: 'w-11 text-sm', lg: 'w-14 text-lg' };
const dotClass = { sm: 'h-2.5 w-2.5', md: 'h-3 w-3', lg: 'h-3.5 w-3.5' };

/** Deterministic soft gradient per name, so placeholder avatars feel alive. */
function gradientFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `linear-gradient(135deg, hsl(${hue} 72% 58%), hsl(${(hue + 45) % 360} 78% 52%))`;
}

export function Avatar({ name, avatarUrl, size = 'md', online }: AvatarProps) {
  const initials = name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <span
      className={`relative inline-flex shrink-0 rounded-full ${
        online ? 'bg-gradient-to-br from-emerald-400 to-teal-500 p-[2px]' : ''
      }`}
    >
      <span
        className={`${sizeClass[size]} flex aspect-square items-center justify-center overflow-hidden rounded-full font-semibold text-white shadow-sm ${
          online ? 'ring-2 ring-base-100' : ''
        }`}
        style={avatarUrl ? undefined : { backgroundImage: gradientFor(name || '?') }}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt={name} className="h-full w-full object-cover" />
        ) : (
          <span>{initials || '?'}</span>
        )}
      </span>
      {online !== undefined && (
        <span
          className={`${dotClass[size]} absolute right-0 bottom-0 rounded-full ring-2 ring-base-100 ${
            online ? 'bg-emerald-500' : 'bg-base-300'
          }`}
          title={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}
