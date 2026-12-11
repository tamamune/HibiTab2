interface StatusBadgeProps {
  variant: 'accent' | 'success' | 'warning' | 'muted';
  label: string;
}

export function StatusBadge({ variant, label }: StatusBadgeProps) {
  return <span className={`badge badge-${variant}`}>{label}</span>;
}
