import React from 'react';
import { Bell, Pin, AlertCircle, Calendar, Sparkles } from 'lucide-react';
import { Announcement } from '../../types';
import { formatGregorianDateTime, formatHebrewDate } from '../../utils/date';
import { BuildingNameText } from '../common/BuildingNameText';

interface OwnerAnnouncementsScreenProps {
  announcements: Announcement[];
}

export const OwnerAnnouncementsScreen: React.FC<OwnerAnnouncementsScreenProps> = ({
  announcements
}) => {
  return (
    <div className="space-y-6 max-w-4xl lg:max-w-none mx-auto pb-12" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
            <Bell className="w-6 h-6 text-brand-700" />
            <span>לוח מודעות והודעות ועד הבית</span>
          </h2>
          <p className="text-sm text-sand-500">
            עדכונים שוטפים, עבודות תחזוקה והודעות רשמיות לדיירי <BuildingNameText />
          </p>
        </div>

        <span className="text-xs font-bold text-brand-800 bg-brand-50 px-3 py-1.5 rounded-full border border-brand-200">
          {announcements.length} הודעות פעילות
        </span>
      </div>

      {/* Announcements List */}
      {announcements.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-3">
          <Bell className="w-12 h-12 text-sand-300 mx-auto" />
          <h3 className="text-lg font-bold text-sand-700">אין הודעות חדשות מוועד הבית</h3>
          <p className="text-sm text-sand-500">
            כאשר ועד הבית יפרסם הודעות או עדכונים על תחזוקת הבניין, הם יופיעו כאן.
          </p>
        </div>
      ) : (
        <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-4 lg:items-start">
          {announcements.map((ann) => {
            const isUrgent = ann.priority === 'URGENT';
            const isPinned = ann.pinned;

            return (
              <div
                key={ann.id}
                className={`bg-white rounded-3xl p-6 border-2 transition-all shadow-xs space-y-4 ${
                  isUrgent
                    ? 'border-danger-300 bg-danger-50/20'
                    : isPinned
                    ? 'border-accent-300/80 bg-accent-50/15'
                    : 'border-sand-200 hover:border-sand-300'
                }`}
              >
                {/* Meta header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-100 pb-3">
                  <div className="flex items-center gap-2">
                    {isPinned && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-accent-100 text-accent-900 border border-accent-300">
                        <Pin className="w-3 h-3 text-accent-700" />
                        <span>הודעה נעוצה</span>
                      </span>
                    )}
                    {isUrgent && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-danger-100 text-danger-900 border border-danger-300">
                        <AlertCircle className="w-3 h-3 text-danger-700" />
                        <span>דחוף</span>
                      </span>
                    )}
                    <span className="text-xs text-sand-500 font-medium flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{formatGregorianDateTime(ann.publishedAt || ann.createdAt)}</span>
                      <span>•</span>
                      <span className="text-brand-900 font-semibold">
                        {formatHebrewDate(ann.publishedAt || ann.createdAt)}
                      </span>
                    </span>
                  </div>

                  <span className="text-xs font-bold text-sand-500">
                    מאת: {ann.authorName || 'ועד הבית'}
                  </span>
                </div>

                {/* Content */}
                <div className="space-y-2">
                  <h3 className="text-xl font-black text-sand-900 tracking-tight leading-snug">
                    {ann.title}
                  </h3>
                  <div className="text-base text-sand-700 leading-relaxed whitespace-pre-line font-medium">
                    {ann.content}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
