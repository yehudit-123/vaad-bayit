import React from 'react';
import { buildingDisplayName, committeeDisplayName } from '../../domain/buildingIdentity';
import { useBuildingIdentity } from '../../context/buildingIdentityStore';

/** The building name from the building settings ("ועד הבית <name>" with `committee`). */
export const BuildingNameText: React.FC<{ committee?: boolean }> = ({ committee }) => {
  const identity = useBuildingIdentity();
  return <>{committee ? committeeDisplayName(identity) : buildingDisplayName(identity)}</>;
};
