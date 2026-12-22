import React from 'react';

export interface TabItem {
  id: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
}

export interface TabsProps {
  tabs: TabItem[];
  activeTab: string;
  onChange: (id: string) => void;
  variant?: 'pills' | 'underline';
  size?: 'sm' | 'md';
  className?: string;
}

export const Tabs: React.FC<TabsProps> = ({
  tabs,
  activeTab,
  onChange,
  variant = 'pills',
  size = 'md',
  className = ''
}) => {
  if (variant === 'underline') {
    return (
      <div className={`flex items-center gap-6 border-b border-sand-200 overflow-x-auto scrollbar-none ${className}`}>
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              className={`
                flex items-center gap-2 py-3 px-1 border-b-2 font-semibold text-sm transition-all duration-150 whitespace-nowrap cursor-pointer
                ${
                  isActive
                    ? 'border-brand-700 text-brand-800'
                    : 'border-transparent text-sand-500 hover:text-sand-800 hover:border-sand-300'
                }
              `}
            >
              {tab.icon && <span className="shrink-0">{tab.icon}</span>}
              <span>{tab.label}</span>
              {tab.badge && <span className="shrink-0">{tab.badge}</span>}
            </button>
          );
        })}
      </div>
    );
  }

  // Pills variant (default). Phones: the pills wrap onto more lines, so every tab stays visible;
  // from 640px one row, never wider than its container (it scrolls inside if it must).
  return (
    <div
      className={`flex flex-wrap rounded-3xl sm:inline-flex sm:flex-nowrap sm:rounded-full max-w-full items-center gap-1.5 p-1.5 bg-sand-100 border border-sand-200/80 overflow-x-auto scrollbar-none ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`
              flex items-center gap-2 font-semibold rounded-full transition-all duration-150 select-none whitespace-nowrap cursor-pointer
              ${size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'}
              ${
                isActive
                  ? 'bg-brand-700 text-white shadow-soft'
                  : 'text-sand-600 hover:text-sand-900 hover:bg-white/60'
              }
            `}
          >
            {tab.icon && <span className="shrink-0">{tab.icon}</span>}
            <span>{tab.label}</span>
            {tab.badge && <span className="shrink-0">{tab.badge}</span>}
          </button>
        );
      })}
    </div>
  );
};
