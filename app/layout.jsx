// The game itself is a single static page (public/game.html, served at /). This layout only
// wraps Next.js's own pages, such as the 404 page.
export const metadata = {
  title: 'STELLARIS',
  icons: { icon: { url: '/favicon.svg', type: 'image/svg+xml' } }
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#02050a', color: '#cfeefa', fontFamily: 'monospace' }}>{children}</body>
    </html>
  );
}
