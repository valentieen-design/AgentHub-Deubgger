import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'AgentHub | Engineering Control Plane', description: 'Governed AI engineering, debugging and quality operations.' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
