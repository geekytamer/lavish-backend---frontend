import { createContext, useContext } from 'react';

export const ToastContext = createContext({ notify: () => {} });

/** notify({ type: 'success' | 'error' | 'info', message }) */
export const useToast = () => useContext(ToastContext);
