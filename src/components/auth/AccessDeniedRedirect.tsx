import React, { useEffect, useRef } from 'react';
import { Navigate } from 'react-router-dom';
import { useToast } from '../../context/ToastContext';

/** Sends the user to a page they can open and says why. */
export const AccessDeniedRedirect: React.FC<{ to: string }> = ({ to }) => {
  const { showToast } = useToast();
  const told = useRef(false);
  useEffect(() => {
    if (told.current) return;
    told.current = true;
    showToast("You don't have access to that page", 'error');
  }, [showToast]);
  return <Navigate to={to} replace />;
};
