import React, { useState } from 'react';
import { ShieldAlert, KeyRound } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Input } from './Input';
import { useAuth } from '../../context/AuthContext';

export interface ReAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  actionTitle: string;
}

export const ReAuthModal: React.FC<ReAuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  actionTitle
}) => {
  const { currentUser } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const clean = code.trim().toUpperCase();
    if (!clean) {
      setError('נא להזין קוד אימות');
      return;
    }

    if (!currentUser?.uid) {
      setError('משתמש לא מחובר');
      return;
    }

    setIsVerifying(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const resp = await fetch('/api/auth/verify-totp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: currentUser.uid,
          token: clean
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const resData = await resp.json();
      if (resData.valid) {
        setCode('');
        onSuccess();
        onClose();
      } else {
        setError(resData.error || 'קוד שגוי או שפג תוקפו. נסו שוב.');
      }
    } catch (err: any) {
      setError(
        err.name === 'AbortError'
          ? 'זמן ההמתנה לאימות מול השרת פג (8 שניות).'
          : 'שגיאה בעת אימות הקוד מול השרת.'
      );
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="אימות מנהל מוגבר"
      description="פעולה רגישה זו דורשת אישור נוסף באמצעות קוד אימות (TOTP)"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="p-4 bg-warning-50 border border-warning-200 rounded-xl flex items-start gap-3">
          <ShieldAlert className="w-6 h-6 text-warning-700 shrink-0 mt-0.5" />
          <div className="text-sm text-warning-900 leading-relaxed">
            <span className="font-bold">פעולה מוגנת: </span>
            <span>{actionTitle}</span>
            <p className="mt-1 text-xs text-warning-700">
              לשמירה על בטיחות הכספים והנתונים, הזינו את הקוד בן 6 הספרות מאפליקציית האימות שלכם (או קוד שחזור).
            </p>
          </div>
        </div>

        <Input
          label="קוד אימות (6 ספרות או קוד שחזור)"
          type="text"
          maxLength={10}
          placeholder="000000"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError('');
          }}
          error={error}
          autoFocus
          className="text-center text-2xl tracking-widest font-mono font-bold"
          icon={<KeyRound className="w-5 h-5" />}
        />

        <div className="flex flex-col gap-2 pt-2">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isVerifying}
            className="w-full"
          >
            אישור וביצוע הפעולה
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            className="w-full"
          >
            ביטול
          </Button>
        </div>
      </form>
    </Modal>
  );
};
