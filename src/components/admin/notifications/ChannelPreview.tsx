import React, { useMemo } from 'react';
import { Mail, MessageSquare, PhoneCall } from 'lucide-react';
import { buildChannelTexts } from '../../../domain/notificationChannelTexts';

interface ChannelPreviewProps {
  title: string;
  body: string;
  templateName: string;
  templateVariables: string[];
  buildingName: string;
}

/**
 * The exact text of every channel (SPEC A9): built with the same pure function the
 * dispatcher uses when sending, so the preview and the sent message always match.
 */
export const ChannelPreview: React.FC<ChannelPreviewProps> = ({
  title,
  body,
  templateName,
  templateVariables,
  buildingName
}) => {
  const texts = useMemo(
    () => buildChannelTexts({ title, body, templateName, templateVariables }, buildingName),
    [title, body, templateName, templateVariables, buildingName]
  );

  return (
    <div className="space-y-3" data-testid="channel-preview">
      <p className="text-xs text-sand-600 leading-relaxed">
        כל בעל דירה מקבל מייל, ובנוסף וואטסאפ (סמארטפון) או הודעה קולית (טלפון כשר או קווי). השליחה נדחית בשבת, בחג
        ובשעות השקט בכל הערוצים.
      </p>

      <section className="bg-sand-50 border border-sand-200 rounded-xl p-3 space-y-1.5" data-testid="preview-email">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-sand-800">
          <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>מייל</span>
        </h3>
        <div className="text-xs text-sand-600">
          נושא: <span className="font-semibold text-sand-900">{texts.email.subject}</span>
        </div>
        <div className="text-sm text-sand-800 whitespace-pre-wrap leading-relaxed">{texts.email.text}</div>
      </section>

      <section className="bg-success-50 border border-success-200 rounded-xl p-3 space-y-1.5" data-testid="preview-whatsapp">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-success-800">
          <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>וואטסאפ</span>
          <span className="font-normal text-success-800">· תבנית {texts.whatsapp.templateName}</span>
        </h3>
        <div className="text-sm text-sand-800 whitespace-pre-wrap leading-relaxed">{texts.whatsapp.text}</div>
      </section>

      <section className="bg-brand-50 border border-brand-200 rounded-xl p-3 space-y-1.5" data-testid="preview-voice">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-brand-800">
          <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>הודעה קולית (נוסח ההקראה)</span>
        </h3>
        <div className="text-sm text-sand-800 whitespace-pre-wrap leading-relaxed">{texts.voice.script}</div>
      </section>
    </div>
  );
};
