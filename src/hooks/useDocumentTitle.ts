import { useEffect } from 'react';
import { APP_NAME } from '../lib/documentTitle';

/** Sets the browser tab's title while mounted, and puts back the app's name after. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(
    () => () => {
      document.title = APP_NAME;
    },
    [],
  );
}
