import { createRoot } from 'react-dom/client';

// ?replay=1 opens the replay page (plain DOM, no scene); the game viewer is the default.
// Each page is its own chunk, so the replay page never downloads three.js or rapier.
const root = createRoot(document.getElementById('root')!);
if (new URLSearchParams(location.search).get('replay') === '1') {
  const { ReplayPage } = await import('./replay/Replay.tsx');
  root.render(<ReplayPage />);
} else {
  const { GameViewer } = await import('./GameViewer.tsx');
  root.render(<GameViewer />);
}
