import { Globe } from 'lucide-react';
import { useState } from 'react';

interface TabFaviconProps {
  src?: string;
  size?: number;
}

export function TabFavicon({ src, size = 16 }: TabFaviconProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <span
        style={{
          width: size,
          height: size,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          color: 'var(--text-muted)',
        }}
      >
        <Globe size={Math.max(12, size - 2)} />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
      style={{
        width: size,
        height: size,
        borderRadius: 3,
        objectFit: 'contain',
        flexShrink: 0,
      }}
    />
  );
}
