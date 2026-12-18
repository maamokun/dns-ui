import { Button } from '@chakra-ui/react';
import { RefreshCw } from 'lucide-react';

/** Icon-only page refresh button; place it last in the page header so it sits top-right. */
export function RefreshButton({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick} loading={loading} aria-label="更新" title="更新">
      <RefreshCw size={14} />
    </Button>
  );
}
