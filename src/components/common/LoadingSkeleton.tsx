import React from 'react';

export interface LoadingSkeletonProps {
  type?: 'card' | 'table' | 'tiles' | 'hero' | 'chart';
  rows?: number;
  className?: string;
}

export const LoadingSkeleton: React.FC<LoadingSkeletonProps> = ({
  type = 'card',
  rows = 4,
  className = ''
}) => {
  if (type === 'hero') {
    return (
      <div className={`bg-white rounded-3xl p-6 sm:p-8 border border-sand-200 animate-pulse space-y-6 ${className}`}>
        <div className="flex justify-between items-center">
          <div className="space-y-2">
            <div className="h-4 bg-sand-200 rounded-full w-32" />
            <div className="h-10 bg-sand-200 rounded-2xl w-56" />
          </div>
          <div className="h-10 bg-sand-200 rounded-full w-28" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-sand-100">
          <div className="h-20 bg-sand-100 rounded-2xl" />
          <div className="h-20 bg-sand-100 rounded-2xl" />
          <div className="h-20 bg-sand-100 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (type === 'tiles') {
    return (
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 animate-pulse ${className}`}>
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="bg-white rounded-2xl p-5 border border-sand-200 flex items-center gap-4">
            <div className="w-12 h-12 motif-arched bg-sand-200 shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="h-3 bg-sand-200 rounded-full w-20" />
              <div className="h-6 bg-sand-200 rounded-lg w-28" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (type === 'table') {
    return (
      <div className={`bg-white rounded-3xl border border-sand-200 overflow-hidden animate-pulse ${className}`}>
        <div className="p-5 border-b border-sand-100 flex justify-between items-center">
          <div className="h-5 bg-sand-200 rounded-full w-40" />
          <div className="h-9 bg-sand-200 rounded-full w-24" />
        </div>
        <div className="p-4 space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="h-12 bg-sand-100 rounded-xl w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (type === 'chart') {
    return (
      <div className={`bg-white rounded-3xl p-6 border border-sand-200 animate-pulse space-y-6 ${className}`}>
        <div className="h-5 bg-sand-200 rounded-full w-36" />
        <div className="h-56 bg-sand-100 rounded-2xl flex items-end justify-around p-4 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="bg-sand-200 motif-arched-sm w-10"
              style={{ height: `${35 + (i % 3) * 25}%` }}
            />
          ))}
        </div>
      </div>
    );
  }

  // Card default
  return (
    <div className={`bg-white rounded-3xl p-6 border border-sand-200 animate-pulse space-y-4 ${className}`}>
      <div className="h-5 bg-sand-200 rounded-full w-1/3" />
      <div className="h-4 bg-sand-100 rounded-full w-2/3" />
      <div className="h-28 bg-sand-100 rounded-2xl w-full" />
    </div>
  );
};
