interface AvatarProps {
  name: string;
  avatarUrl: string | null;
  size?: 'sm' | 'md' | 'lg';
  online?: boolean;
}

const sizeClass = { sm: 'w-9', md: 'w-11', lg: 'w-14' };

export function Avatar({ name, avatarUrl, size = 'md', online }: AvatarProps) {
  const initials = name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <div className={`avatar ${avatarUrl ? '' : 'avatar-placeholder'} ${online ? 'avatar-online' : ''}`}>
      <div className={`${sizeClass[size]} rounded-full bg-primary text-primary-content`}>
        {avatarUrl ? <img src={avatarUrl} alt={name} /> : <span>{initials || '?'}</span>}
      </div>
    </div>
  );
}
