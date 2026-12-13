import type { Metadata } from 'next';
import './globals.css';
import { IdentityProvider } from './identity-provider';

export const metadata: Metadata = { title: 'AgentHub | Engineering Control Plane', description: 'Governed AI engineering, debugging and quality operations.' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><IdentityProvider>{children}</IdentityProvider></body></html>;
}
