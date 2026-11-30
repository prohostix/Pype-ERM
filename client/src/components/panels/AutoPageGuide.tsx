import { useEffect, useState } from 'react';
import { PageGuide } from '@/components/panels/PageGuide';
import { buildPageGuide } from '@/lib/autoGuide';

// The header's "How to use" button, for every page that has no guide of its own
export function AutoPageGuide({ pageName, purpose }: { pageName: string; purpose?: string }) {
  const [hasOwn, setHasOwn] = useState(false);

  useEffect(() => {
    const content = document.querySelector('[data-page-content]');
    if (!content) return;
    const check = () => setHasOwn(Boolean(content.querySelector('[data-page-guide]')));
    check();
    const watcher = new MutationObserver(check);
    watcher.observe(content, { childList: true, subtree: true });
    return () => watcher.disconnect();
  }, [pageName]);

  if (hasOwn) return null;
  return <PageGuide key={pageName} build={() => buildPageGuide(document.querySelector<HTMLElement>('[data-page-content]') || document.body, pageName, purpose)} />;
}
