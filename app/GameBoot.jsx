'use client';

import { useEffect } from 'react';

// Starts the game after hydration. src/main.js runs once per page load: it builds the
// renderer, HUD and menus on the markup that page.jsx rendered.
export default function GameBoot() {
  useEffect(() => {
    import('../src/main.js');
  }, []);
  return null;
}
