import React from 'react';
import { Card } from '../common/Card';
import { EmptyState } from '../common/EmptyState';
import { Sparkles, ArrowRight } from 'lucide-react';
import { Button } from '../common/Button';

export interface ComingSoonScreenProps {
  title: string;
  stageNumber?: string;
  description: string;
  icon?: React.ReactNode;
  expectedInStage?: string;
  onBackToDashboard?: () => void;
}

export const ComingSoonScreen: React.FC<ComingSoonScreenProps> = ({
  title,
  stageNumber,
  description,
  icon = <Sparkles className="w-8 h-8 text-brand-700" />,
  expectedInStage,
  onBackToDashboard
}) => {
  return (
    <div className="space-y-6 max-w-4xl mx-auto py-6" dir="rtl">
      <Card padding="lg" className="border-brand-100 bg-gradient-to-b from-brand-50/30 to-white">
        <EmptyState
          icon={icon}
          badge={expectedInStage ? `מתוכנן לשלב הבא (${expectedInStage})` : 'בקרוב במערכת'}
          title={title}
          description={description}
          actionText={onBackToDashboard ? 'חזרה ללוח הבקרה' : undefined}
          onAction={onBackToDashboard}
        />
      </Card>
    </div>
  );
};
