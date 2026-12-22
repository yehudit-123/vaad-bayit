import React from 'react';

/**
 * The building logo (public/icon.svg), shown as-is: login, side menu, owner portal header,
 * verify page. The same file is the favicon, the app icon and the PDF header logo.
 */
export const BrandLogo: React.FC<{ size?: number; className?: string }> = ({ size = 44, className = '' }) => (
  <img
    src="/icon.svg"
    width={size}
    height={size}
    alt="לוגו ועד הבית"
    className={`shrink-0 select-none ${className}`}
    draggable={false}
  />
);
