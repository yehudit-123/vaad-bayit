import React from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  FlaskConical,
  Mail,
  MessageSquare,
  MinusCircle,
  PhoneCall,
  RotateCw,
  Send,
  Smartphone,
  XCircle
} from 'lucide-react';
import type { NotificationChannelType, SendLogStatus } from '../../../types';

/** Send-log status badges: color + icon + Hebrew text (DESIGN §notifications). */
export const STATUS_META: Record<SendLogStatus, { label: string; className: string; icon: React.ReactNode }> = {
  queued: {
    label: 'בתור',
    className: 'bg-sand-100 text-sand-700 border-sand-200',
    icon: <Clock className="w-3.5 h-3.5 shrink-0" />
  },
  postponed: {
    label: 'נדחה',
    className: 'bg-accent-50 text-accent-800 border-accent-200',
    icon: <CalendarClock className="w-3.5 h-3.5 shrink-0" />
  },
  sent: {
    label: 'נשלח',
    className: 'bg-brand-50 text-brand-800 border-brand-200',
    icon: <Send className="w-3.5 h-3.5 shrink-0" />
  },
  delivered: {
    label: 'נמסר',
    className: 'bg-success-50 text-success-800 border-success-200',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
  },
  failed: {
    label: 'נכשל',
    className: 'bg-danger-50 text-danger-800 border-danger-200',
    icon: <XCircle className="w-3.5 h-3.5 shrink-0" />
  },
  mock: {
    label: 'Mock (בדיקה)',
    className: 'bg-brand-50 text-brand-800 border-brand-200',
    icon: <FlaskConical className="w-3.5 h-3.5 shrink-0" />
  },
  retrying: {
    label: 'ממתין לניסיון חוזר',
    className: 'bg-accent-50 text-accent-800 border-accent-200',
    icon: <RotateCw className="w-3.5 h-3.5 shrink-0" />
  },
  skipped: {
    label: 'לא נשלח',
    className: 'bg-sand-100 text-sand-700 border-sand-300',
    icon: <MinusCircle className="w-3.5 h-3.5 shrink-0" />
  }
};

export const CHANNEL_META: Record<NotificationChannelType, { label: string; icon: React.ReactNode }> = {
  email: { label: 'מייל', icon: <Mail className="w-4 h-4 text-sand-700 shrink-0" /> },
  whatsapp: { label: 'וואטסאפ', icon: <MessageSquare className="w-4 h-4 text-success-700 shrink-0" /> },
  voice: { label: 'הודעה קולית', icon: <PhoneCall className="w-4 h-4 text-brand-700 shrink-0" /> },
  // Older entries only:
  sms: { label: 'SMS', icon: <Smartphone className="w-4 h-4 text-brand-700 shrink-0" /> },
  mock: { label: 'Mock', icon: <FlaskConical className="w-4 h-4 text-brand-700 shrink-0" /> }
};
