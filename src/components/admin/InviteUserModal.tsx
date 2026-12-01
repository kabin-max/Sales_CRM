import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { UserRole } from '../../types/crm';

interface InviteUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInvited: () => void;
}

export const InviteUserModal: React.FC<InviteUserModalProps> = ({
  isOpen,
  onClose,
  onInvited,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>(UserRole.SALES_REP);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !email.includes('@')) {
      showToast('Please provide a valid email address', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.createInvitation({
        email: email.trim().toLowerCase(),
        role,
        invitedBy: user?.id || '',
      });

      showToast(`Invitation sent to ${email.trim()}`, 'success');
      setEmail('');
      onInvited();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to send invitation';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-member-title"
        className="crm-modal max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="invite-member-title" className="text-sm font-semibold text-slate-900">
            Invite Team Member
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="crm-modal-body space-y-3.5">
            <div>
              <label htmlFor="invite-email" className="crm-label">
                Work Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@digosolution.com"
                className="crm-input w-full"
              />
            </div>

            <div>
              <label htmlFor="invite-role" className="crm-label">Department / Role</label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="crm-select w-full"
              >
                <option value={UserRole.SALES_REP}>Sales</option>
                <option value={UserRole.MARKETING}>Digital Marketing</option>
                <option value={UserRole.HR}>Human Resources</option>
                <option value={UserRole.ACCOUNTS}>Finance &amp; Accounts</option>
                <option value={UserRole.OPS}>Support &amp; Delivery</option>
                <option value={UserRole.ADMIN}>Administrator</option>
              </select>
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Sending...' : 'Send Invite'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
