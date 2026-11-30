import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'DeepClaw',
  description: 'An evidence-driven research workspace. Organize literature, inspect source excerpts, and develop research reports with an OpenClaw agent.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-US" className="h-full">
      <body className="h-full overflow-hidden">{children}</body>
    </html>
  );
}
