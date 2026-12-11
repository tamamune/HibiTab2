import { Laptop, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { formatRelativeDuration } from '../utils/date';

export interface ExistingDeviceOption {
  deviceId: string;
  deviceName: string;
  updatedAt: number;
  tabCount: number;
}

interface DeviceNameModalProps {
  existingDevices: ExistingDeviceOption[];
  onSelectExisting: (deviceId: string, deviceName: string) => void;
  onCreateNew: (deviceName: string) => void;
  onClose: () => void;
}

export function DeviceNameModal({
  existingDevices,
  onSelectExisting,
  onCreateNew,
  onClose,
}: DeviceNameModalProps) {
  const [newName, setNewName] = useState('');
  const now = Date.now();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateNew(newName.trim());
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        zIndex: 2000,
      }}
    >
      <div
        className="card"
        style={{
          width: '100%',
          maxWidth: 380,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>この PC の名前を設定</strong>
          <button className="btn-icon" onClick={onClose} title="閉じる">
            <X size={16} />
          </button>
        </div>

        <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Google ドライブでタブや設定を共有するため、この PC の名前を選択または新規登録してください。
        </p>

        {existingDevices.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>
              Google ドライブに保存されている名前を使う
            </div>
            {existingDevices.map((dev) => (
              <button
                key={dev.deviceId}
                className="btn btn-secondary"
                style={{ justifyContent: 'space-between', padding: '8px 10px' }}
                onClick={() => onSelectExisting(dev.deviceId, dev.deviceName)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Laptop size={14} />
                  <span>{dev.deviceName}</span>
                </span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {dev.tabCount}タブ • {formatRelativeDuration(now - dev.updatedAt)}
                </span>
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>
            新しい PC 名を登録する
          </div>
          <input
            type="text"
            placeholder="例: 自宅PC, 会社ノート"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            autoFocus
            required
          />
          <button type="submit" className="btn btn-primary" disabled={!newName.trim()}>
            <Plus size={14} />
            この名前で登録して同期
          </button>
        </form>
      </div>
    </div>
  );
}
