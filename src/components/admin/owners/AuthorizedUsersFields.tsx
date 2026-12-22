import React from 'react';
import { Plus } from 'lucide-react';
import type { OwnerAuthorizedContact } from '../../../types';
import { Button } from '../../common/Button';
import { Input } from '../../common/Input';

/** The owner account form's list of users allowed to sign in to the owner portal. */

interface AuthorizedUsersFieldsProps {
  authorizedUsers: OwnerAuthorizedContact[]
  setAuthorizedUsers: (users: OwnerAuthorizedContact[]) => void
  handleAddAuthUser: () => void
  handleRemoveAuthUser: (index: number) => void
}

export const AuthorizedUsersFields: React.FC<AuthorizedUsersFieldsProps> = ({ authorizedUsers, setAuthorizedUsers, handleAddAuthUser, handleRemoveAuthUser }) => (
  <>
    {/* Authorized Users for Login */}
    <div className="space-y-3 pt-3 border-t border-sand-200">
      <div className="flex items-center justify-between">
        <div>
          <label className="text-base font-bold text-sand-900 block">
            משתמשים מורשים להתחברות
          </label>
          <p className="text-xs text-sand-500">
            רק משתמשים עם כתובת דוא״ל זו יורשו להיכנס לפורטל הדייר
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={handleAddAuthUser}
          icon={<Plus className="w-4 h-4" />}
          className="text-xs py-1.5"
        >
          הוסף משתמש מורשה
        </Button>
      </div>

      <div className="space-y-3">
        {authorizedUsers.map((user, idx) => (
          <div
            key={idx}
            className="p-3.5 bg-sand-50 rounded-xl border border-sand-200 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-5">
              <Input
                label="כתובת דוא״ל להתחברות"
                type="email"
                value={user.email}
                placeholder="user@example.com"
                onChange={(e) => {
                  const updated = [...authorizedUsers];
                  updated[idx].email = e.target.value;
                  setAuthorizedUsers(updated);
                }}
                required
              />
            </div>
            <div className="sm:col-span-4">
              <Input
                label="שם מלא"
                value={user.fullName}
                placeholder="שם"
                onChange={(e) => {
                  const updated = [...authorizedUsers];
                  updated[idx].fullName = e.target.value;
                  setAuthorizedUsers(updated);
                }}
              />
            </div>
            <div className="sm:col-span-2">
              <Input
                label="קרבה"
                value={user.relationship}
                placeholder="בעלים/בן זוג"
                onChange={(e) => {
                  const updated = [...authorizedUsers];
                  updated[idx].relationship = e.target.value;
                  setAuthorizedUsers(updated);
                }}
              />
            </div>
            <div className="sm:col-span-1 pb-1">
              {authorizedUsers.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRemoveAuthUser(idx)}
                  className="p-2 text-danger-600 hover:bg-danger-50 rounded-lg cursor-pointer"
                  title="הסר משתמש"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  </>
);
