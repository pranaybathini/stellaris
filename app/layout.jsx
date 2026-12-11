import '../src/ui/style.css';

export const metadata = {
  title: 'STELLARIS // Interstellar Combat',
  description: 'STELLARIS: build your starfighter, jump through hyperspace and fight across eight star systems. Runs in your browser.',
  icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' } }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#02050a'
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
