import type { Metadata } from 'next';
import { WidgetDeck } from '@/components/WidgetDeck';

export const metadata: Metadata = {
  title: 'Mr. Crumbs — Companion Widget',
  description:
    'Second-monitor companion widget for Mr. Crumbs: live voice, PigeonCoop health, inline approvals, and quick chat.',
};

export default function WidgetPage() {
  return <WidgetDeck />;
}
